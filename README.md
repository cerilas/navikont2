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
