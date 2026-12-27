import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';
import 'package:navikont_patient/copy.dart';
import 'package:navikont_patient/main.dart';
import 'support.dart';

Future<FakeServer> open(WidgetTester t, Map<String, dynamic> over) async {
  t.view.physicalSize = const Size(1170, 5400);
  t.view.devicePixelRatio = 3;
  addTearDown(t.view.reset);
  final s = FakeServer(view(over)), m = await ready(s);
  await t.pumpWidget(NavikontApp(m));
  await t.pumpAndSettle();
  return s;
}

FilledButton filled(WidgetTester t, String label) => t.widget<FilledButton>(find.widgetWithText(FilledButton, label));

void main() {
  testWidgets('participation needs an explicit choice', (t) async {
    final s = await open(t, {'nextAction': 'ACCEPT_PARTICIPATION', 'block': 'AWAITING_ACCEPTANCE'});
    expect(find.text('Katılmak istemiyorum'), findsOneWidget);
    await t.tap(find.text('Katılmak istiyorum'));
    await t.pumpAndSettle();
    expect(s.commands.single.body, '{"choice":"ACCEPT"}');
  });

  testWidgets('safety hold hides tasks and shows no active plan', (t) async {
    await open(t, {'nextAction': 'SAFETY_HOLD', 'block': 'SAFETY_HOLD', 'modules': {for (var i = 1; i <= 8; i++) 'M$i': false}, 'plan': {'status': {'code': 'HOLD', 'title': 'Şu anda uygulanacak aktif bir planınız yok', 'text': 'Planınız doktorunuz tarafından geçici olarak bekletildi.'}, 'teachback': null, 'current': null, 'upcoming': null, 'previous': <dynamic>[]}});
    expect(find.text(Copy.notEmergency), findsOneWidget);
    expect(find.text('Bilgiler'), findsNothing);
    await t.tap(find.text('Planım'));
    await t.pumpAndSettle();
    expect(find.text('Şu anda uygulanacak aktif bir planınız yok'), findsOneWidget);
    expect(find.textContaining('dakika'), findsNothing);
  });

  testWidgets('a decision shows its own branch text above the doctor message', (t) async {
    final d = {'code': 'UPDATE', 'doctor': 'Dr. Sentetik', 'published_at': '2026-12-26T06:00:00Z', 'd4': null};
    await open(t, {'decisions': [
      {...d, 'patient_message': 'Yeni mesaj', 'planDecision': 'STEP_BACK_PLAN', 'branch': {'title': 'Sentetik karar başlığı', 'text': ['Sentetik açıklama']}},
      {...d, 'patient_message': 'Eski mesaj', 'planDecision': 'PROGRESS_PLAN', 'branch': null},
    ]});
    await t.tap(find.text('Planım'));
    await t.pumpAndSettle();
    expect(t.getTopLeft(find.text('Sentetik karar başlığı')).dy, lessThan(t.getTopLeft(find.text('Yeni mesaj')).dy));
    expect(find.text('Sentetik açıklama'), findsOneWidget);
    expect(find.text('Eski mesaj'), findsOneWidget);
    expect(find.textContaining('_PLAN'), findsNothing);
  });

  testWidgets('an observation task never carries a benefit statement', (t) async {
    Map<String, dynamic> order(String id, String mode) => {'id': id, 'component': 'CAFFEINE', 'mode': mode, 'state': 'ACTIVE', 'purpose': 'Sentetik amaç', 'instruction': 'Sentetik açıklama', 'rationale': {'targetSymptom': 'ani sıkışma'}, 'startAt': '2026-12-20T06:00:00Z', 'reviewAt': '2027-01-20T06:00:00Z'};
    final s = await open(t, {'modules': {for (var i = 1; i <= 8; i++) 'M$i': i < 8}, 'orders': [order(session, 'OBSERVE_ONLY')]});
    expect(find.textContaining('Yalnız gözlem'), findsOneWidget);
    expect(find.textContaining('Hedef belirti'), findsNothing);
    expect(s.commands, isEmpty);
    await t.pumpWidget(const SizedBox());
    await open(t, {'modules': {for (var i = 1; i <= 8; i++) 'M$i': i < 8}, 'orders': [order(session, 'MODIFY')]});
    expect(find.textContaining('Yalnız gözlem'), findsNothing);
    expect(find.textContaining('Hedef belirti: ani sıkışma'), findsOneWidget);
  });

  testWidgets('an unknown state is not guessed', (t) async {
    await open(t, {'nextAction': 'SOMETHING_NEW'});
    expect(find.text('Güncel durumunuz gösterilemiyor'), findsOneWidget);
  });

  testWidgets('diary: no submit before 24 h; review and confirmation needed after', (t) async {
    await open(t, {'nextAction': 'BASELINE_DIARY', 'diaries': [openDiary(hours: 23)]});
    await t.tap(find.text('Günlüğe devam et'));
    await t.pumpAndSettle();
    for (final e in eventNames.values) {
      expect(find.text(e), findsOneWidget);
    }
    expect(find.text('Günlüğü tamamla ve gönder'), findsNothing);
  });

  testWidgets('an expired session closes open pages and shows sign-in', (t) async {
    final s = await open(t, {'nextAction': 'BASELINE_DIARY', 'diaries': [openDiary()]});
    await t.tap(find.text('Günlüğe devam et'));
    await t.pumpAndSettle();
    await t.ensureVisible(find.text('Hayır, istemiyorum'));
    await t.pumpAndSettle();
    s.expired = true;
    await t.tap(find.text('Hayır, istemiyorum'));
    await t.pumpAndSettle();
    expect(find.text('Giriş yap'), findsWidgets);
    expect(find.text('Açık bir günlük yok. Güncel durumunuz Ana Sayfa’da.'), findsNothing);
    expect(find.byType(BackButton), findsNothing);
  });

  testWidgets('diary: success text appears only after the server accepted', (t) async {
    final s = await open(t, {'nextAction': 'BASELINE_DIARY', 'diaries': [openDiary()]});
    await t.tap(find.text('Günlüğe devam et'));
    await t.pumpAndSettle();
    expect(filled(t, 'Günlüğü tamamla ve gönder').onPressed, isNull);
    await t.tap(find.text('Kayıtlarımı gözden geçirdim'));
    await t.pumpAndSettle();
    s.offline = true;
    await t.tap(find.text('Günlüğü tamamla ve gönder'));
    await t.pumpAndSettle();
    expect(find.text(Copy.submitConfirm), findsOneWidget);
    await t.tap(find.text('Gönder'));
    await t.pumpAndSettle();
    expect(find.text(Copy.submitted), findsNothing);
    s.offline = false;
    await t.tap(find.text('Günlüğü tamamla ve gönder'));
    await t.pumpAndSettle();
    await t.tap(find.text('Gönder'));
    await t.pumpAndSettle();
    expect(find.text(Copy.submitted), findsOneWidget);
    expect(s.commands.map((c) => c.headers['idempotency-key']).toSet(), hasLength(1));
  });

  testWidgets('unmeasured volume is sent as not measured, never as zero', (t) async {
    final s = await open(t, {'nextAction': 'BASELINE_DIARY', 'diaries': [openDiary()]});
    await t.tap(find.text('Günlüğe devam et'));
    await t.pumpAndSettle();
    await t.tap(find.text('İşedim'));
    await t.pumpAndSettle();
    expect(filled(t, 'Kaydet').onPressed, isNull);
    await t.tap(find.text('Şimdi oldu'));
    await t.tap(find.text('Ölçmedim'));
    await t.pumpAndSettle();
    await t.tap(find.text('Kaydet'));
    await t.pumpAndSettle();
    expect(s.commands.single.body, contains('"volumeStatus":"NOT_MEASURED"'));
    expect(s.commands.single.body, isNot(contains('volumeMl')));
  });

  testWidgets('step check: exact questions, nothing preselected, patient may stay', (t) async {
    final s = await open(t, {'modules': {for (var i = 1; i <= 8; i++) 'M$i': i < 6}, 'application': {'startedAt': '2026-12-19T06:00:00Z', 'day': 8, 'due': null, 'dueCompleted': false, 'stepCheckAvailable': true}});
    s.onCommand = (r) => json({'id': '33333333-3333-4333-8333-333333333333', 'eligible': true, 'reasons': <String>[], 'offerHelp': false, 'nextIntervalMinutes': 75});
    await t.tap(find.text('Haftalık plan kontrolü'));
    await t.pumpAndSettle();
    for (final q in [Copy.step1, Copy.step2, Copy.step3]) {
      expect(find.text(q), findsOneWidget);
    }
    await t.tap(find.text('Kaydet'));
    await t.pumpAndSettle();
    expect(s.commands.single.body, '{}'); // unanswered stays unanswered
    await t.tap(find.text('Şimdilik mevcut aralıkta kal'));
    await t.pumpAndSettle();
    expect(s.commands, hasLength(1));
  });

  testWidgets('help has the exact safety text and stays available after closure', (t) async {
    final s = await open(t, {'state': 'CLOSED', 'nextAction': 'CLOSED', 'block': 'CLOSED', 'closureCode': 'C6', 'currentInstruction': 'Sentetik talimat.', 'modules': {for (var i = 1; i <= 8; i++) 'M$i': false}});
    expect(find.text(Copy.closedTitle), findsOneWidget);
    expect(find.text(Copy.closed('Sentetik talimat')), findsOneWidget);
    await t.tap(find.widgetWithText(NavigationDestination, 'Yardım'));
    await t.pumpAndSettle();
    await t.tap(find.text('Yeni güvenlik belirtisi').last);
    await t.pumpAndSettle();
    expect(find.text(Copy.safety), findsOneWidget);
    await t.enterText(find.byType(TextField), 'Sentetik bildirim');
    await t.pumpAndSettle();
    await t.tap(find.text('Güvenlik bildirimi gönder'));
    await t.pumpAndSettle();
    expect(s.commands.single.url.path, endsWith('/safety-declarations'));
    expect(find.textContaining('doktorunuzun bildirimi gördüğü anlamına gelmez'), findsOneWidget);
  });

  testWidgets('large text and tap targets', (t) async {
    final handle = t.ensureSemantics();
    t.platformDispatcher.textScaleFactorTestValue = 2;
    addTearDown(t.platformDispatcher.clearTextScaleFactorTestValue);
    await open(t, {'nextAction': 'START_APPLICATION'});
    expect(t.takeException(), isNull);
    await expectLater(t, meetsGuideline(androidTapTargetGuideline));
    await expectLater(t, meetsGuideline(labeledTapTargetGuideline));
    await expectLater(t, meetsGuideline(textContrastGuideline));
    handle.dispose();
  });
}
