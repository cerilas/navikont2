# Navikont V2

Hasta uygulaması (Flutter), doktor paneli, yönetim paneli (React), ortak API (NestJS), worker ve PostgreSQL.
Staging paketi: `docs/spec/content-runtime.json` yalnız önizleme ve mobil metin doğrulamasında kullanılan alanları içerir.
Tam kaynaklar, geçmiş atamalar, inceleme notları, kanıtlar ve aşağıda adı geçen iç belgeler yetkili yerel çalışma alanında tutulur.
Kaynak değiştiğinde o çalışma alanında `node --import tsx packages/content-tools/src/export-runtime.ts` ve ardından `npm run spec:validate` çalıştırılır.
Yerel açık kararlar: `docs/open-decisions.md`.

**Durum:** geliştirme sürümü. Pilot veya canlı kullanım için hazır değildir. Yalnız sentetik veri kullanılır.

## Yapı

| Klasör | İçerik |
|---|---|
| `apps/patient-mobile` | Hasta uygulaması (iOS, Android) |
| `apps/doctor-web`, `apps/admin-web` | Web panelleri |
| `apps/api`, `apps/worker` | Sunucu, zamanlanmış işler |
| `packages/clinical-domain` | Klinik kurallar (saf fonksiyonlar) |
| `packages/contracts` | API sözleşmesi, OpenAPI ve Dart üretimi |
| `packages/db` | Şema, taşıma, satır düzeyi güvenlik |
| `packages/content-tools` | Kaynak metin dondurma ve doğrulama |
| `infra` | Dockerfile, Railway şablonları, web sunucusu |

## Tasarım dili

| Yüzey | Sistem | Yer |
|---|---|---|
| iOS | Liquid Glass: çubuklar ve uyarılar UIKit bileşenidir, camı sistem çizer | `ios/Runner/AppDelegate.swift`, `lib/ui/platform.dart` |
| Android | Material 3 Expressive | `lib/ui/platform.dart` |
| Doktor ve yönetim paneli | shadcn/ui bileşenleri, Geist renkleri ve yazı tipi | `packages/web-ui` |

Ayrıntı: `docs/adr/0002-design-systems.md`.

## Kurulum

Gerekenler: Node 22–24, pnpm 12.31.0, Flutter 3.50.4. Docker gerekmez; yerel PostgreSQL paketle gelir.

```sh
npx -y pnpm@12.31.0 install
npm run dev:db          # DATABASE_URL ve sentetik hesap adlarını yazar; açık kalsın
```

API ve worker için ayrı terminallerde:

```sh
export APP_ENV=local EXPECTED_DATASET_ID=navikont-v2-local SYNTHETIC_LOGIN_CODE=yerel-kod
export ALLOWED_ORIGINS=http://localhost:5173,http://localhost:5174
export DATABASE_URL=...   # dev:db çıktısından
npm run dev:api           # 3000
npm run dev:worker
```

Paneller: `npx -y pnpm@12.31.0 dev:doctor` (5173) ve `npx -y pnpm@12.31.0 dev:admin` (5174).

Hasta uygulaması:

```sh
cd apps/patient-mobile
flutter run --dart-define=API_URL=http://127.0.0.1:3000   # Android emülatöründe http://10.0.2.2:3000
```

Sentetik hesaplar: `dr.sentetik`, `yonetici`, `hasta.a`, `hasta.b`. Giriş kodu `SYNTHETIC_LOGIN_CODE` değeridir. Canlı ortamda bu giriş kapalıdır.

## Hastanın sisteme girişi

1. Yönetim panelinde **Hasta ekle**: ad, cep telefonu, kullanıcı adı, kayıt kimliği. Panel karekodlu giriş kartını bir kez gösterir; yazdırıp hastaya verin.
2. Hasta uygulamada **Giriş kartım var**: karekodu okutur veya kodu yazar, telefonuna gelen kodu girer, şifresini belirler.
3. Programı doktor başlatır. Kart programa kabul anlamına gelmez.

Şifresini unutan hastaya **Yeni giriş kartı** verilir. Kart 72 saat geçerlidir ve bir kez kullanılır.

Kodlar Cerilas ile gider. Ayarlar `.env.local` dosyasındadır (`.env.example`); depoya girmez. Verisi korunan yerel ortam: `npm run demo` (API 3000, veri `.pgdata/demo`). **Bu ortam gerçek mesaj gönderir.** Testler göndermez.

## Yayımlanan podcastler (iOS ve Android)

`apps/api/podcasts` dört yapay zekâ seslendirmesini ve zamanlı altyazıları içerir. WAV dosyaları API'nin `/podcasts/M1-D1.wav`, `/podcasts/M1-D2.wav`, `/podcasts/M1-D3.wav`, `/podcasts/M4-CORE.wav` adreslerinde herkese açıktır. Normal mobil sürümde sunum bayrağı veya gömülü WAV gerekmez. Staging'deki ilk sentetik dersler yalnız eşleşen metin sürümünde önizleme sunar; bu klinik onay değildir.

1. `0004_podcasts` geçişi ile API'yi, yönetim panelini ve HTTPS API adresiyle derlenen mobil sürümü dağıtın. Uygulama oynatmadan önce ders erişimini, sürümü, kayıt boyutunu ve SHA-256 değerini denetler. WAV isteği oturum bilgisi taşımaz. Oynatıcı kapanınca geçici dosya silinir.
2. `npm run podcasts:attach -- M1-D1` paketteki kaydı doğrular. Kaynaklar değiştiğinde yetkili çalışma alanında `python3 scripts/sunum/lessons.py --bundle-podcasts` herkese açık paketi yeniden üretir. Özel kayıtlar için bunun yerine `NAVIKONT_RECORDINGS`, `npm run podcasts:prepare` ve `.env.example` içindeki `MEDIA_*` S3 ayarlarını kullanın. Özel kayıtlar için bağlantı 120 saniye geçerlidir.
3. Ses, altyazı, kullanım hakkı ve klinik eşdeğerlik incelendikten sonra yetkili operatör aynı ortama ait `APP_ENV`, `EXPECTED_DATASET_ID` ve sınırlı `DATABASE_URL` değerleriyle `npm run podcasts:attach -- M1-D1 <kurum-uuid> <taslak-uuid> <mevcut-taslak-sha256>` çalıştırır. `M1-D2`, `M1-D3`, `M4-CORE` için kendi taslaklarıyla tekrarlanır. Bu işlem yalnız belirtilen, kayıtsız taslağı günceller; yayın engellerini kaldırmaz. Kayıt değişikliği yeni taslak gerektirir.
4. Yönetim → İçerik → Önizle bölümünde kayıt özeti ve metnini kontrol edin. Yetkili onayı ve ayrıca **Yayımla** işlemi gerekir. Uygulama yalnız yayımlanmış ve engeli olmayan sürümün kaydını gösterir. Kayıt ve metin aynı eğitimin alternatifleridir.

## Sunum modu (toplantı ve ekran kaydı)

macOS'ta bağımlılıklar kurulduktan sonra Finder'dan `Navikont Sunum.command` dosyasına çift tıklamak aşağıdaki ilk iki adımı çalıştırır. Açık bir sunum varsa onu kullanır.

1. Proje kökünde `npm run sunum` çalıştır. [Sunum kumandasını](http://127.0.0.1:4100/) aç. Sunucu çalışırken terminali açık tut.
2. iPhone 17 Pro simülatörü açıkken ayrı bir terminalde `npm run sunum:ios` çalıştır. Bu derleme `127.0.0.1:4100` kullanır; oturum ve taslaklar yalnız bellektedir.
3. Kumandadaki bağlantılarla yönetimi (`yonetici`) ve doktoru (`dr.sentetik`) aç. İki bağlantının adresleri farklıdır; aynı tarayıcıda iki oturum açık kalır. Yerel prova giriş kodu `test-code`.
4. Yönetimden yeni bir **sentetik** hasta ekle. Simülatörde kart kodunu elle gir; telefon kodu kumandada belirir. Hızlı başlangıç için `hasta.b` ve aynı prova giriş kodu kullanılabilir. Doktor panelinde ilgili hasta için Nokta 0’ı başlat.
5. Kumanda son başlatılan dosyayı izler. Tek hasta ile ilerle. Tarihleri İstanbul saatine göre seç. Örnek takvim yalnız ileri gider. Saat atlayınca açık web panelini yenile; mobilde ana sayfaya dön. Açık formlar kendiliğinden yenilenmez.
6. Örnek eğitim ve özet düğmeleri yalnız ilgili görev açıksa görünür. Açık günlüğü doldurmak süreyi en az 72 saate getirir ve 21 örnek olay ekler. Gönderimi, katılımı, M4 provasını, doktor kararlarını ve kapanışı kullanıcı yapar. Gerçek bir katılımcının yanıtlarını veya onaylanmış bir tedaviyi temsil etmez.
7. **Baştan başla → Provayı sıfırla** yeni bir geçici veritabanı açar. Sekmeleri yenileyip tekrar giriş yap. Sunucuyu durdurunca prova silinir. Tarayıcıyı kapatmak tek başına sunucuyu durdurmaz.

Bu komut Railway, `.pgdata/demo`, SMS veya WhatsApp kullanmaz. Herkese açık bir adresle paylaşma. Yalnız yerel portlar 4100 ve 55464 gerekir. `npm run demo` ve `npm run sunum` farklı ortamlardır.

**Eğitim önizlemesi:** `npm run sunum:ios`, Python 3 ile medya paketini hazırlayıp uygulamayı açar. Özel kaynaklar mevcutsa M1'de podcast ve animasyon, M2 hazırlığında iki animasyon ve M4 ortak bölümünde podcast açılır. Medya oynatmak bölümü tamamlamaz. Kaynaklar yoksa metinle devam edilir.

**Ses kayıtları:** Sunum derlemesi kaynak belgeler yoksa repodaki dört podcasti kullanır. Yeni seslendirmeleri hazırlamak için `../Navikont-Seslendirme/Kayitlar/` içinde `M1-D1.wav`, `M1-D2.wav`, `M1-D3.wav`, `M4-CORE.wav` ve `timings.json` birlikte saklanır. Farklı bir klasör için `NAVIKONT_RECORDINGS` ayarlanabilir. `npm run sunum:medya` kaynak kayıtlarla altyazıların eşleşmesini kontrol eder. WAV dosyaları sunum derlemesi sırasında mobil pakete geçici olarak eklenir. Derlemeyi başka bir mobil derlemeyle aynı anda çalıştırmayın. Animasyonlarda cihazın Türkçe sesi kullanılır. `.dart_tool/lessons.json` ve sunum derlemesi paylaşılmamalıdır.

Tarayıcı provası (sunum sunucusu kapalıyken, Playwright Chromium kurulu olmalı): `npm run test:sunum`. Test kendi geçici sunucusunu açar, hasta komutlarını mobil API üzerinden gönderir.

## Testler

```sh
npm run typecheck
npm test                  # klinik kurallar, 41 KT, 16 EERM testi, hasta girişi, olumsuz senaryolar (gerçek PostgreSQL)
npm run spec:validate     # yayımlanan metinler kaynakla aynı mı
npm run openapi:check     # üretilen sözleşme güncel mi
npm run e2e               # doktor ve yönetim paneli, tarayıcıda
cd apps/patient-mobile && flutter analyze && flutter test
```

Simülatörde hasta akışı: bir terminalde `npx tsx scripts/e2e-stack.ts`, diğerinde

```sh
cd apps/patient-mobile
flutter test integration_test/patient_flow_test.dart -d "iPhone 17 Pro" --dart-define=API_URL=http://127.0.0.1:3000
```

Giriş kartı akışı için aynı komutu `integration_test/card_activation_test.dart` ile çalıştırın; gerçek mesaj gönderen bir ortamı reddeder.

Android ekran çıktıları cihaz olmadan üretilir: `FLUTTER_ROOT=<flutter klasörü> flutter test --dart-define=SCREENS=true`.

Sonuçlar: `docs/evidence/`, izlenebilirlik: `docs/traceability.csv` (`npm run trace` ile üretilir). EERM sonuçları `docs/evidence/eerm-results.md` dosyasındadır ve KT sayısına eklenmez.

## Yayın

`docs/runbooks/operations.md`. Docker imajları, Railway şablonları ve CI dosyası henüz çalıştırılmadı.
Eski sistemin deposu, servisleri ve veritabanı bu projede kullanılmaz.
