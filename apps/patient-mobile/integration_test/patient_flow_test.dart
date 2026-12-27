// Drives the real app against the real API and PostgreSQL (scripts/e2e-stack.ts). The doctor acts through the API.
import 'dart:convert';
import 'dart:math';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:integration_test/integration_test.dart';
import 'package:material_ui/material_ui.dart';
import 'package:navikont_patient/copy.dart';
import 'package:navikont_patient/data/api.dart';
import 'package:navikont_patient/data/app_model.dart';
import 'package:navikont_patient/data/vault.dart';
import 'package:navikont_patient/main.dart';
import 'package:navikont_patient/ui/platform.dart';

const base = String.fromEnvironment('API_URL', defaultValue: 'http://127.0.0.1:3000');
const control = String.fromEnvironment('CONTROL_URL', defaultValue: 'http://127.0.0.1:3999');

class Doctor {
  late String token, episode;
  Map<String, String> get _h => {'content-type': 'application/json', 'authorization': 'Bearer $token', 'idempotency-key': 'it-${Random().nextInt(1 << 32)}-${DateTime.now().microsecondsSinceEpoch}'};
  Future<dynamic> get(String p) async => jsonDecode((await http.get(Uri.parse('$base/api/v1$p'), headers: _h)).body);
  Future<dynamic> post(String p, Map<String, dynamic> b) async {
    final r = await http.post(Uri.parse('$base/api/v1$p'), headers: _h, body: jsonEncode(b));
    if (r.statusCode != 200) throw StateError('$p ${r.statusCode} ${r.body}');
    return jsonDecode(r.body);
  }

  Future<dynamic> file() => get('/clinician/episodes/$episode');
  Future<void> signIn() async {
    final r = await http.post(Uri.parse('$base/api/v1/auth/session'), headers: {'content-type': 'application/json'}, body: jsonEncode({'subject': 'dr.sentetik', 'code': 'test-code', 'client': 'mobile'}));
    token = jsonDecode(r.body)['token'];
  }

  Future<void> admit() async {
    await signIn();
    final p = (await get('/clinician/patients') as List).firstWhere((x) => x['patient'] == 'Sentetik Hasta B');
    episode = p['episode_id'] ?? (await post('/program-episodes', {'patientId': p['patient_id'], 'timezone': 'Europe/Istanbul'}))['id'];
    final f = await file();
    await post('/episodes/$episode/eligibility-decisions', {
      'protocolVersionId': f['protocol']['id'], 'identityConfirmed': true, 'complaint': 'Sentetik', 'history': 'Sentetik', 'medications': 'Sentetik', 'findings': 'Sentetik',
      'flags': [for (final i in f['protocol']['items']) {'itemId': i['id'], 'answer': 'ABSENT'}], 'decision': 'ELIGIBLE', 'rationale': 'Sentetik', 'nextStep': 'Sentetik',
    });
  }

  Future<void> publishPlan(DateTime now) async {
    final k = ((await file())['checkpoints'] as List).firstWhere((x) => x['kind'] == 'CHECKIN_1')['id'], e = '/episodes/$episode';
    await post('$e/checkpoints/$k/start', {});
    final d = await post('$e/checkpoints/$k/decisions', {
      'code': 'PUBLISH_PLAN', 'rationale': 'Sentetik', 'patientMessage': 'Sentetik hasta mesajı',
      'plan': {'type': 'B_CONDITIONAL', 'startMinutes': 60, 'targetMinutes': 90, 'incrementMinutes': 15, 'minStepDays': 7, 'steps': [60, 75, 90], 'effectiveAt': now.toUtc().toIso8601String(), 'reviewDueAt': now.add(const Duration(days: 30)).toUtc().toIso8601String()},
    });
    await post('$e/decisions/${d['id']}/publish', {'expectedVersion': (await file())['version']});
  }
}

void main() {
  IntegrationTestWidgetsFlutterBinding.ensureInitialized();
  testWidgets('admission to real-life application, then a safety report', (t) async {
    final doctor = Doctor(), m = AppModel(Api(base), MemoryVault());
    Future<void> shot(String name) async {
      await t.pumpAndSettle();
      await http.get(Uri.parse('$control/shot?name=hasta-$name'));
    }

    Future<void> until(Finder f) async {
      for (var i = 0; i < 100 && f.evaluate().isEmpty; i++) {
        await t.pump(const Duration(milliseconds: 100));
      }
      expect(f, findsWidgets);
    }

    Future<void> tap(Object what) async {
      final f = what is Finder ? what : find.text('$what');
      await until(f);
      // centred, because content also scrolls below the glass bars
      await Scrollable.ensureVisible(t.element(f.last), alignment: .5);
      await t.pumpAndSettle();
      await t.tap(f.last);
      await t.pumpAndSettle();
    }

    Future<void> advance(Duration d) async {
      await http.get(Uri.parse('$control/advance?ms=${d.inMilliseconds}'));
      await m.refresh();
      await t.pumpAndSettle();
    }

    // reads every section, ticks its statements, then answers until each item is understood
    Future<void> learn(int module) async {
      while (find.widgetWithText(FilledButton, 'Devam et').evaluate().isNotEmpty) {
        await tap(find.widgetWithText(FilledButton, 'Devam et'));
        await until(find.byWidgetPredicate((w) => w is FilledButton && w.child is Text && ['Devam et', 'Onayla ve bilgi kontrolüne geç'].contains((w.child! as Text).data)));
        for (var i = 0; i < find.byType(CheckTile).evaluate().length; i++) {
          await tap(find.byType(CheckTile).at(i));
        }
        final confirm = find.text('Onayla ve bilgi kontrolüne geç');
        await tap(confirm.evaluate().isNotEmpty ? confirm : find.widgetWithText(FilledButton, 'Devam et'));
        await until(find.text('İçerik'));
      }
      await tap('Bilgi kontrolüne geç');
      while (find.text('Yanıtlarınız kaydedildi.').evaluate().isEmpty) {
        for (var o = 0; find.text('Yanıtınız doğru').evaluate().isEmpty; o++) {
          await tap(find.byType(ChoiceTile<int>).at(o));
          await tap('Yanıtla');
          await until(find.byWidgetPredicate((w) => w is Text && (w.data == 'Yanıtınız doğru' || w.data == 'Bilgiyi gözden geçirip yeniden yanıtlayın')));
        }
        await tap(find.widgetWithText(FilledButton, 'Devam et'));
      }
      await tap('Kapat');
    }

    // Test taps stay inside Flutter and cannot press a UIKit bar, so the bar's own callback is used here.
    Finder bar(String part) => find.byWidgetPredicate((w) => w is SystemBar && w.params.containsKey(part));
    Future<void> press(String part, int i) async {
      t.widget<SystemBar>(bar(part).last).onTap(i);
      await t.pumpAndSettle();
    }

    Future<void> home() async {
      while (bar('back').evaluate().isNotEmpty) {
        await press('back', -1);
      }
    }

    await doctor.admit();
    await m.start();
    await t.pumpWidget(NavikontApp(m));
    await t.pumpAndSettle();
    Future<void> signIn() async {
      await until(find.widgetWithText(FilledButton, 'Giriş yap'));
      await t.enterText(find.byType(TextField).at(0), 'hasta.b');
      await t.enterText(find.byType(TextField).at(1), 'test-code');
      await tap(find.widgetWithText(FilledButton, 'Giriş yap'));
    }

    await signIn();
    await until(find.text('Programa katılım'));
    await shot('katilim');
    await tap('Katılmak istiyorum');

    await tap(find.widgetWithText(FilledButton, 'Devam et'));
    await shot('m1');
    await learn(1);
    await home();
    await tap(find.widgetWithText(FilledButton, 'Devam et'));
    await learn(2);
    await home();

    await tap('Günlüğü başlat');
    await until(find.text('Hızlı kayıt ekle'));
    await advance(const Duration(hours: 2));
    await shot('gunluk');
    await tap('İşedim');
    await tap('Şimdi oldu');
    await tap('Ölçtüm');
    await t.enterText(find.byType(TextField).first, '220');
    await t.pumpAndSettle();
    await shot('gunluk-kayit');
    await tap(find.widgetWithText(FilledButton, 'Kaydet'));
    await advance(const Duration(hours: 3));
    await tap('Sıvı içtim');
    await tap('Şimdi oldu');
    await tap('Bilmiyorum');
    await tap(find.widgetWithText(FilledButton, 'Kaydet'));
    expect(find.text('Günlüğü tamamla ve gönder'), findsNothing);
    await advance(const Duration(hours: 20));
    // the 12-hour sessions of both people have ended by now
    await doctor.signIn();
    await signIn();
    await until(find.text('Günlüğe devam et'));
    await shot('gunluk-ana-sayfa');
    await tap('Günlüğe devam et');
    await until(find.text(Copy.diaryMinimum));
    await Scrollable.ensureVisible(t.element(find.text(Copy.summaryBoundary)), alignment: .55);
    await shot('kayit-grafigi');
    await tap('Kayıtlarımı gözden geçirdim');
    await tap('Günlüğü tamamla ve gönder');
    // the real system alert opens and closes; the answer itself is then supplied by the test
    await Future<void>.delayed(const Duration(seconds: 1));
    await shot('gonderim-onayi');
    closeAlert();
    await t.pumpAndSettle();
    expect(find.text(Copy.submitted), findsNothing);
    t.binding.defaultBinaryMessenger.setMockMethodCallHandler(alertChannel, (c) async => c.method == 'show' ? 'send' : null);
    await tap('Günlüğü tamamla ve gönder');
    await until(find.text(Copy.submitted));
    await shot('gunluk-gonderildi');
    await tap('Ana sayfaya dön');

    await doctor.publishPlan(m.now());
    await m.refresh();
    await t.pumpAndSettle();
    await press('tabs', 1);
    await until(find.text('60 dakika'));
    await shot('plan');
    await press('tabs', 0);
    await tap(find.widgetWithText(FilledButton, 'Devam et'));
    await learn(3);
    await home();
    await tap(find.widgetWithText(FilledButton, 'Devam et'));
    await learn(4);
    await tap('Provaya başla');
    await until(find.text('Adım 1 / 13'));
    await shot('prova');
    for (var step = 1; step <= 13; step++) {
      await until(find.text('Adım $step / 13'));
      for (var o = 0; find.text('Seç').evaluate().isNotEmpty; o++) {
        await tap(find.byType(ChoiceTile<String>).at(o));
        await tap('Seç');
      }
      await tap(step < 13 ? find.widgetWithText(FilledButton, 'Devam et') : 'Provayı kaydet');
    }
    await until(find.text('Provanız kaydedildi.'));
    await tap('Kapat');
    await home();

    await tap('Uygulamaya başla');
    await tap('Özeti aç');
    await tap(find.byType(ChoiceTile<String>).at(0));
    await shot('gunluk-ozet');
    await tap(find.widgetWithText(FilledButton, 'Kaydet'));
    await until(find.text('Şu anda yapmanız gereken bir görev yok'));
    await shot('ana-sayfa');
    expect((await doctor.file())['summaries'], hasLength(1));

    await press('tabs', 3);
    await tap('Yeni güvenlik belirtisi');
    await t.enterText(find.byType(TextField), 'Sentetik bildirim');
    await t.pumpAndSettle();
    await shot('guvenlik');
    await tap('Güvenlik bildirimi gönder');
    await tap('Kapat');
    await press('tabs', 0);
    await until(find.text('Göreviniz bekletiliyor'));
    await shot('bekletme');
    expect((await doctor.file())['block'], 'SAFETY_HOLD');
  });
}
