// A patient opens the account with a clinic card on the real app, API and PostgreSQL (scripts/e2e-stack.ts). The admin acts through the API.
import 'dart:convert';
import 'dart:math';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:integration_test/integration_test.dart';
import 'package:material_ui/material_ui.dart';
import 'package:navikont_patient/data/api.dart';
import 'package:navikont_patient/data/app_model.dart';
import 'package:navikont_patient/data/vault.dart';
import 'package:navikont_patient/main.dart';

const base = String.fromEnvironment('API_URL', defaultValue: 'http://127.0.0.1:3100');
const control = String.fromEnvironment('CONTROL_URL', defaultValue: 'http://127.0.0.1:4099');

void main() {
  IntegrationTestWidgetsFlutterBinding.ensureInitialized();
  testWidgets('clinic card to signed-in patient, then a normal sign-in', (t) async {
    // refuses a stack that would send a real message
    expect(jsonDecode((await http.get(Uri.parse('$control/now'))).body)['codes'], 'CAPTURED');
    final headers = {'content-type': 'application/json'};
    Future<dynamic> post(String p, Map<String, dynamic> b) async {
      final r = await http.post(Uri.parse('$base/api/v1$p'), headers: {...headers, 'idempotency-key': 'card-${Random().nextInt(1 << 32)}'}, body: jsonEncode(b));
      if (r.statusCode != 200) throw StateError('$p ${r.statusCode} ${r.body}');
      return jsonDecode(r.body);
    }

    headers['authorization'] = 'Bearer ${(await post('/auth/session', {'subject': 'yonetici', 'code': 'test-code', 'client': 'mobile'}))['token']}';
    final site = jsonDecode((await http.get(Uri.parse('$base/api/v1/admin/overview'), headers: headers)).body)['sites'][0]['id'];
    final name = 'kart.${DateTime.now().millisecondsSinceEpoch}';
    final user = await post('/admin/roles', {'subject': name, 'displayName': 'Sentetik Kart', 'role': 'PATIENT', 'siteId': site, 'recordRef': 'SENTETIK-$name'});
    final card = await post('/admin/patients/${user['userId']}/invites', {'phone': '05100000003'});

    final m = AppModel(Api(base), MemoryVault());
    Future<void> shot(String n) async {
      await t.pumpAndSettle();
      await http.get(Uri.parse('$control/shot?name=hasta-$n'));
    }

    Future<void> until(Finder f) async {
      for (var i = 0; i < 100 && f.evaluate().isEmpty; i++) {
        await t.pump(const Duration(milliseconds: 100));
      }
      expect(f, findsWidgets);
    }

    Future<void> tap(String text) async {
      final f = find.text(text);
      await until(f);
      await Scrollable.ensureVisible(t.element(f.last), alignment: .5);
      await t.pumpAndSettle();
      await t.tap(f.last);
      await t.pumpAndSettle();
    }

    Future<void> type(int i, String text) async {
      await t.enterText(find.byType(TextField).at(i), text);
      await t.pumpAndSettle();
    }

    await m.start();
    await t.pumpWidget(NavikontApp(m));
    await until(find.text('Giriş kartım var'));
    await shot('giris');
    await tap('Giriş kartım var');
    await tap('Karekodu okut'); // no camera on a simulator: the page must explain and leave typing possible
    await until(find.textContaining('Kamera kullanılamıyor'));
    await shot('karekod-kamera-yok');
    t.state<NavigatorState>(find.byType(Navigator).first).pop();
    await t.pumpAndSettle();
    await type(0, card['code']);
    await shot('kart-kodu');
    await tap('Kodu WhatsApp ile gönder');
    await until(find.text('Şifrenizi belirleyin'));
    final otp = jsonDecode((await http.get(Uri.parse('$control/otp'))).body)['otp']['code'];
    await type(0, otp);
    await type(1, 'sentetik-sifre-3');
    await type(2, 'sentetik-sifre-3');
    FocusManager.instance.primaryFocus?.unfocus();
    await shot('sifre-belirleme');
    await tap('Şifremi kaydet ve giriş yap');
    await until(find.text('Programınız henüz başlatılmadı'));
    await shot('program-bekleniyor');
    await tap('Çıkış');
    await until(find.text('Giriş yap'));
    await type(0, name);
    await type(1, 'sentetik-sifre-3');
    await tap('Giriş yap');
    await until(find.text('Programınız henüz başlatılmadı'));
  });
}
