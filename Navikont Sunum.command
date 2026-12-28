#!/usr/bin/python3
"""Finder'dan çift tıklayarak yerel Navikont provasını aç."""
import fcntl
import json
import os
from pathlib import Path
import shutil
import signal
import subprocess as sp
import sys
import time
import urllib.error
import urllib.request

launcher = Path(__file__).resolve()
root = launcher.parent
home = Path.home()
url = "http://127.0.0.1:4100/"
bundle = "com.navikont.v2.unassigned.navikontPatient"
phone = "iPhone 17 Pro"
check_only = "--check" in sys.argv
http = urllib.request.build_opener(urllib.request.ProxyHandler({}))


def presentation():
    req = urllib.request.Request(url + "sunum/state", headers={"X-Navikont": "sunum"})
    try:
        with http.open(req, timeout=3) as response:
            state = json.load(response)
            if state.get("revision") and "milestones" in state:
                return True
    except urllib.error.HTTPError as exc:
        if exc.code == 409:
            raise RuntimeError("Sunumda bir işlem sürüyor. Biraz sonra tekrar çift tıklayın.") from exc
    except urllib.error.URLError as exc:
        if isinstance(exc.reason, ConnectionRefusedError):
            return False
        raise
    raise RuntimeError("4100 numaralı bağlantı noktasında farklı bir uygulama var.")


def simulator():
    devices = json.loads(sp.check_output(["xcrun", "simctl", "list", "devices", "available", "-j"]))
    phones = [d for group in devices["devices"].values() for d in group if d["name"] == phone]
    if not phones:
        raise RuntimeError(f"Xcode'da {phone} simülatörü bulunamadı.")
    return next((d for d in phones if d["state"] == "Booted"), phones[-1])


def main():
    os.chdir(root)
    # Finder may not inherit the PATH used in the development terminal.
    paths = [home / "development/flutter/bin", Path("/opt/homebrew/bin"), Path("/usr/local/bin")]
    nodes = sorted((home / ".nvm/versions/node").glob("v24.*/bin"), reverse=True)
    os.environ["PATH"] = os.pathsep.join([str(p) for p in nodes + paths] + [os.environ["PATH"]])
    print("\n  NAVİKONT  ·  Yerel sunum\n", flush=True)
    lock = launcher.open("rb")
    try:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
    except BlockingIOError:
        print("Sunum zaten hazırlanıyor. İlk Terminal penceresine dönün.")
        return
    existing = presentation()
    device = simulator()
    udid = device["udid"]
    running = False
    if existing and device["state"] == "Booted":
        processes = sp.check_output(["xcrun", "simctl", "spawn", udid, "launchctl", "list"], text=True)
        running = any(bundle + "[" in line and line.split()[0].isdigit() for line in processes.splitlines())
    if check_only:
        print("Sunum:", "açık" if existing else "kapalı", "·", phone, device["state"], "· Hasta uygulaması:", "açık" if running else "başlatılacak")
        for tool in ("node", "npm", "flutter", "pod"):
            print(tool, shutil.which(tool) or "bulunamadı")
        return

    server = None
    try:
        if not existing:
            print("Sunum hazırlanıyor…", flush=True)
            server = sp.Popen(["node", "--import", "tsx", "scripts/sunum/server.ts"], start_new_session=True)
            deadline = time.monotonic() + 90
            while not presentation():
                if server.poll() is not None or time.monotonic() >= deadline:
                    raise RuntimeError("Sunum başlatılamadı. Yukarıdaki hata mesajını kontrol edin.")
                time.sleep(.4)
        else:
            print("Açık prova korunuyor.")
        print(f"\nKumanda: {url}\nYönetim ve doktor panellerini kumandadan açabilirsiniz.", flush=True)
        sp.run(["open", url], check=False)
        try:
            if not running:
                print(f"{phone} ve hasta uygulaması hazırlanıyor…", flush=True)
                sp.run(["xcrun", "simctl", "bootstatus", udid, "-b"], check=True)
            sp.run(["open", "-a", "Simulator", "--args", "-CurrentDeviceUDID", udid], check=False)
            if not running:
                sp.run(["npm", "run", "sunum:ios", "--", "--device", udid], check=True)
        except (OSError, sp.CalledProcessError) as error:
            print(f"Hasta uygulaması açılamadı: {error}\nKumanda çalışıyor. Tekrar denemek için başlatıcıya çift tıklayın.")
        lock.close()
        if server:
            print("\nBu pencereyi açık tutun. Ctrl+C provayı bitirir ve örnek kayıtları siler.", flush=True)
            server.wait()
        else:
            print("Mevcut sunum açıldı. Bu pencereyi kapatabilirsiniz.")
    finally:
        if server and server.poll() is None:
            server.terminate()
            server.wait(timeout=15)


if __name__ == "__main__":
    for event in (signal.SIGHUP, signal.SIGTERM):
        signal.signal(event, signal.default_int_handler)
    try:
        main()
    except KeyboardInterrupt:
        print("\nBaşlatıcı kapandı.")
    except (RuntimeError, OSError, ValueError, sp.SubprocessError) as error:
        print(f"\nNavikont: {error}", file=sys.stderr)
        if sys.stdin.isatty() and not check_only:
            input("Kapatmak için Enter'a basın.")
        sys.exit(1)
