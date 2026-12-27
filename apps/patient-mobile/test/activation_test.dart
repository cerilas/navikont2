import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';
import 'package:navikont_patient/data/app_model.dart';
import 'package:navikont_patient/data/vault.dart';
import 'package:navikont_patient/main.dart';
import 'support.dart';

void main() {
  late FakeServer s;
  Future<AppModel> open(WidgetTester t) async {
    t.view.physicalSize = const Size(1170, 5400);
    t.view.devicePixelRatio = 3;
    addTearDown(t.view.reset);
    s = FakeServer(view({'nextAction': 'M1'}));
    final m = AppModel(s.api, MemoryVault());
    await m.start();
    await t.pumpWidget(NavikontApp(m));
    await t.pumpAndSettle();
    await t.tap(find.text('Giriş kartım var'));
    await t.pumpAndSettle();
    return m;
  }

  Future<void> type(WidgetTester t, int field, String text) async {
    await t.enterText(find.byType(TextField).at(field), text);
    await t.pumpAndSettle();
  }

  Future<void> tap(WidgetTester t, String text) async {
    await t.tap(find.text(text));
    await t.pumpAndSettle();
  }

  FilledButton filled(WidgetTester t, String label) => t.widget<FilledButton>(find.widgetWithText(FilledButton, label));

  testWidgets('card code, phone code and own password open the account', (t) async {
    final m = await open(t);
    expect(filled(t, 'Kodu WhatsApp ile gönder').onPressed, isNull);
    await type(t, 0, 'ABCDE-23456');
    await tap(t, 'Kodu WhatsApp ile gönder');
    expect(s.access.single, {'code': 'ABCDE-23456', 'channel': 'WHATSAPP'});
    expect(find.textContaining('•••• 0001'), findsOneWidget);
    expect(find.text('hasta.x'), findsOneWidget);
    await type(t, 0, '123456');
    await type(t, 1, 'mavi-kapi-42');
    await type(t, 2, 'mavi-kapi-43');
    expect(find.text('İki şifre aynı değil.'), findsOneWidget);
    expect(filled(t, 'Şifremi kaydet ve giriş yap').onPressed, isNull);
    await type(t, 2, 'mavi-kapi-42');
    await tap(t, 'Şifremi kaydet ve giriş yap');
    expect(s.access.last, {'code': 'ABCDE-23456', 'challengeId': session, 'otp': '123456', 'password': 'mavi-kapi-42'});
    expect(m.phase, Phase.ready);
    expect(find.text('Giriş kartı'), findsNothing); // the activation page is gone
    expect(find.text('Ana Sayfa'), findsWidgets);
  });

  testWidgets('a used card and a wrong code are explained; nothing is signed in', (t) async {
    final m = await open(t);
    await type(t, 0, 'ABCDE23456');
    s.onAccess = (_) => json({'error': 'INVITE_NOT_VALID'}, 409);
    await tap(t, 'Kodu SMS ile gönder');
    expect(find.textContaining('klinikten yeni kart isteyin'), findsOneWidget);
    s.onAccess = null;
    await tap(t, 'Kodu SMS ile gönder');
    expect(find.textContaining('SMS ile gönderildi'), findsOneWidget);
    await type(t, 0, '000000');
    await type(t, 1, 'mavi-kapi-42');
    await type(t, 2, 'mavi-kapi-42');
    s.onAccess = (_) => json({'error': 'OTP_WRONG'}, 409);
    await tap(t, 'Şifremi kaydet ve giriş yap');
    expect(find.textContaining('Doğrulama kodu hatalı'), findsOneWidget);
    expect(m.phase, Phase.signedOut);
  });

  testWidgets('large text and tap targets', (t) async {
    final handle = t.ensureSemantics();
    t.platformDispatcher.textScaleFactorTestValue = 2;
    addTearDown(t.platformDispatcher.clearTextScaleFactorTestValue);
    await open(t);
    await type(t, 0, 'ABCDE23456');
    await tap(t, 'Kodu WhatsApp ile gönder');
    expect(t.takeException(), isNull);
    await expectLater(t, meetsGuideline(androidTapTargetGuideline));
    await expectLater(t, meetsGuideline(labeledTapTargetGuideline));
    await expectLater(t, meetsGuideline(textContrastGuideline));
    handle.dispose();
  });
}
