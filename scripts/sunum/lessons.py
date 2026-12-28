"""Prepare local previews and export the four public AI narrations."""
import base64
import argparse
import hashlib
import json
import os
import re
import subprocess
import wave
import zlib
from contextlib import ExitStack
from pathlib import Path
from xml.etree import ElementTree
from zipfile import ZipFile

root = Path(__file__).resolve().parents[2]
spec = root / "docs/spec"
target = root / "apps/patient-mobile/.dart_tool/lessons.json"
directory = Path(os.getenv("NAVIKONT_RECORDINGS", root.parent / "Navikont-Seslendirme/Kayitlar"))
bundle = root / "apps/api/podcasts"


def paragraphs(part):
    files = json.loads((spec / "source-manifest.json").read_text())["files"]
    item = next(f for f in files if part in f["name"])
    path = spec / "source" / item["name"]
    if hashlib.sha256(path.read_bytes()).hexdigest() != item["sha256"]:
        raise ValueError("Kaynak sürümü değişti. Ses ve sahne eşlemesini tekrar inceleyin.")
    with ZipFile(path) as doc:
        xml = ElementTree.fromstring(doc.read("word/document.xml"))
    return ["".join(t.text or "" for t in p.findall(".//{*}t")) for p in xml.findall(".//{*}p")]


def patient_language(text):
    # November patient-language rules. The locked source files are never edited.
    for before, after in [
        ("ani sıkışma hissi ya da urgency", "ani sıkışma hissi"),
        ("uygun urgency becerileri", "ani sıkışmayla baş etmek için uygun beceriler"),
        ("güncel klinisyen planınız", "doktorunuzun güncel planı"),
        ("klinisyen planı", "doktorunuzun planı"),
        ("klinisyen gözetimli", "doktorunuzun gözetiminde yürütülen"),
        ("klinisyen tarafından", "doktorunuz tarafından"),
        ("OAB’nin", "aşırı aktif mesanenin"), ("OAB’ye", "aşırı aktif mesaneye"),
        ("OAB", "aşırı aktif mesane"), ("Klinisyeniniz", "Doktorunuz"),
        ("klinisyeninizin", "doktorunuzun"), ("klinisyeniniz", "doktorunuz"),
        ("klinisyenle", "doktorunuzla"), ("Klinisyen", "Doktorunuz"),
        ("klinisyen", "doktor"), ("urgency", "ani sıkışma"),
    ]:
        text = text.replace(before, after)
    text = text.strip("“” \n")
    if not text or re.search(r"OAB|klinisyen|üretim notu|altyazı|CLINICAL|{{", text, re.I):
        raise ValueError("Anlatım kaynağı kontrol edilmeli.")
    return text[:1].upper() + text[1:]


def prepare():
    m1 = paragraphs("Modul_1_")
    m4 = paragraphs("Modul_4_")
    rows = json.loads((spec / "content-mapping.json").read_text())
    if isinstance(rows, dict):
        rows = next(v for v in rows.values() if isinstance(v, list))
    copy = {r["sheetRow"]: r["revised"] for r in rows if r["disposition"] in ("preserve", "change")}
    lessons = {}

    def add(key, title, lines, scenes=None):
        if scenes and len(lines) != len(scenes):
            raise ValueError("Sahne sayısı güncel anlatımla eşleşmiyor.")
        cues = []
        for i, line in enumerate(lines):
            for sentence in re.split(r"(?<=[.!?])\s+", patient_language(line)):
                cues.append({"text": sentence, "scene": scenes[i] if scenes else "audio"})
        lessons.setdefault(key, []).append({"title": title, "type": "VIDEO" if scenes else "AUDIO", "cues": cues})

    for day, (start, end, title) in enumerate([
        (601, 612, "Mesaneyi ve belirtileri anlamak"),
        (1008, 1020, "Davranışsal tedaviyi anlayalım"),
        (1526, 1537, "Tedavide kim, ne yapar?"),
    ], 1):
        assert "POD-01" in m1[start - 4] and m1[end].startswith("Ses prodüksiyon")
        add(f"M1-D{day}", title, m1[start:end])

    add("M1-D1", "Mesane nasıl çalışır?", m1[624:655:5],
        ["book", "signal", "wave", "moon", "people", "journey", "doctor"])
    # Only the revised seven spoken lines, never the surrounding production notes.
    scenes = re.findall(r"\d+–\d+ saniye:\s*([^\n]+)", copy[244])
    assert len(scenes) == 7
    add("M1-D2", "Davranışsal tedaviyi anlayalım", scenes, ["path", "book", "doctor", "calendar", "notes", "journey", "wave"])
    add("M1-D3", copy[435], [copy[439], copy[440]], ["journey", "book"])
    parts = re.split(r"\s*•\s*", copy[371])
    add("M2-PREP", copy[430], parts, ["calendar", "notes", "water", "clock", "moon"])
    add("M2-PREP", copy[489], copy[491].split("\n\n"), ["water", "clock", "notes", "moon", "book"])

    # Core only. Never include conditional PFM or adjunct instructions in this track.
    core = [1483, 1501, 1519, 1537, 1555, 1591, 1609, 1645, 1663, 1681]
    assert all(m4[i] == "Tam anlatım" for i in core)
    add("M4-CORE", m4[1482], [m4[i + 1] for i in core])
    return lessons


def recordings(lessons):
    manifest = directory / "timings.json"
    if not manifest.exists():
        return {}
    timing = json.loads(manifest.read_text())
    files = {}
    for key, tracks in lessons.items():
        for track in tracks:
            if track["type"] != "AUDIO" or key not in timing:
                continue
            entry = timing[key]
            if entry.get("titleSpoken"):
                track["cues"].insert(0, {"text": track["title"] + ".", "scene": "audio"})
            path = directory / f"{key}.wav"
            digest = hashlib.sha256(path.read_bytes()).hexdigest()
            text = "\n".join(c["text"] for c in track["cues"])
            if digest != entry["audio"] or hashlib.sha256(text.encode()).hexdigest() != entry["script"]:
                raise ValueError(f"{key}: Kayıt veya metin değişti. Altyazıları yeniden eşleştirin.")
            with wave.open(str(path)) as wav:
                duration = round(1000 * wav.getnframes() / wav.getframerate())
            starts = entry["starts"]
            if (len(starts) != len(track["cues"]) or starts[0] != 0 or starts[-1] >= duration
                    or any(a >= b for a, b in zip(starts, starts[1:]))):
                raise ValueError(f"{key}: Geçersiz altyazı zamanları.")
            name = f"{key}-{digest[:12]}.wav"
            track["recording"] = {"asset": f"assets/podcasts/{name}", "starts": starts, "duration": duration}
            files[name] = path
    return files


def main():
    parser = argparse.ArgumentParser()
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument("--ios", action="store_true")
    mode.add_argument("--test-ios", action="store_true")
    mode.add_argument("--test-published-ios", action="store_true")
    mode.add_argument("--export-podcasts", action="store_true")
    mode.add_argument("--bundle-podcasts", action="store_true")
    parser.add_argument("--device", default="iPhone 17 Pro")
    args = parser.parse_args()
    try:
        lessons = prepare()
    except FileNotFoundError:
        print("Özel kaynaklar yok. Yalnızca mevcut bölüm metinleri kullanılacak.")
        lessons = {}
    files = recordings(lessons)
    if args.export_podcasts or args.bundle_podcasts:
        package = {}
        for key, tracks in lessons.items():
            for track in tracks:
                if "recording" not in track:
                    continue
                recording = track["recording"]
                path = files[Path(recording["asset"]).name]
                package[key] = {
                    "locale": "tr-TR", "title": track["title"], "duration": recording["duration"],
                    "sha256": hashlib.sha256(path.read_bytes()).hexdigest(), "bytes": path.stat().st_size,
                    "starts": recording["starts"], "captions": [cue["text"] for cue in track["cues"]],
                }
        if set(package) != {"M1-D1", "M1-D2", "M1-D3", "M4-CORE"}:
            raise ValueError("Dört doğrulanmış podcast ve altyazı paketi gerekli.")
        destination = bundle if args.bundle_podcasts else directory
        if args.bundle_podcasts:
            bundle.mkdir(exist_ok=True)
            for key in package:
                (bundle / f"{key}.wav").write_bytes((directory / f"{key}.wav").read_bytes())
        (destination / "podcasts.json").write_text(json.dumps(package, ensure_ascii=False, indent=2) + "\n")
        print(f"Dört podcast ve altyazı doğrulandı: {destination}")
        return
    # A fresh checkout has the public recordings but not the original authoring documents.
    if not files and (bundle / "podcasts.json").exists():
        for key, p in json.loads((bundle / "podcasts.json").read_text()).items():
            name = f"{key}-{p['sha256'][:12]}.wav"
            files[name] = bundle / f"{key}.wav"
            track = {"type": "AUDIO", "title": p["title"], "cues": [{"text": t, "scene": "audio"} for t in p["captions"]],
                     "recording": {"asset": f"assets/podcasts/{name}", "duration": p["duration"], "starts": p["starts"]}}
            lessons[key] = [track] + [t for t in lessons.get(key, []) if t["type"] != "AUDIO"]
    data = json.dumps(lessons, ensure_ascii=False).encode()
    target.parent.mkdir(parents=True, exist_ok=True)
    target.write_text(json.dumps({"LESSON_PREVIEWS": base64.b64encode(zlib.compress(data)).decode()}))
    print(f"{sum(map(len, lessons.values()))} yerel medya önizlemesi hazır. WAV kaydı: {len(files)}.", flush=True)
    if not (args.ios or args.test_ios or args.test_published_ios):
        return
    mobile = target.parent.parent
    # Only presentation and integration builds need copies inside Flutter assets.
    with ExitStack() as cleanup:
        if args.test_published_ios:
            files = {f"{key}.wav": bundle / f"{key}.wav" for key in ("M1-D1", "M1-D2", "M1-D3", "M4-CORE")}
            files["podcasts.json"] = bundle / "podcasts.json"
        for name, source in files.items():
            asset = mobile / "assets/podcasts" / name
            with asset.open("xb") as dest:
                cleanup.callback(asset.unlink, missing_ok=True)
                dest.write(source.read_bytes())
        if args.test_published_ios:
            subprocess.run(["flutter", "test", "integration_test/published_podcast_test.dart", "--reporter=expanded",
                            "--no-pub", "-d", args.device, "--dart-define=TEST_PUBLISHED_PODCASTS=true"], cwd=mobile, check=True)
            return
        command = (["test", "integration_test/lesson_media_test.dart", "--reporter=expanded"] if args.test_ios
                   else ["run", "--no-resident"])
        subprocess.run(["flutter", *command, "--no-pub", "-d", args.device,
                        "--dart-define=API_URL=http://127.0.0.1:4100", "--dart-define=PRESENTATION=true",
                        "--dart-define-from-file=.dart_tool/lessons.json"], cwd=mobile, check=True)


if __name__ == "__main__":
    main()
