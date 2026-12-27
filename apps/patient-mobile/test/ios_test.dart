import 'package:cupertino_ui/cupertino_ui.dart' show CupertinoDatePicker;
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart' show TextField;
import 'package:navikont_patient/copy.dart';
import 'package:navikont_patient/main.dart';
import 'package:navikont_patient/ui/platform.dart';
import 'support.dart';

/// The iOS surface with the native side replaced: bars are UIKit views, the alert is a UIAlertController.
void main() {
  late List<MethodCall> alerts;
  String? answer;

  Future<FakeServer> open(WidgetTester t, Map<String, dynamic> over) async {
    alerts = [];
    answer = null;
    t.binding.defaultBinaryMessenger.setMockMethodCallHandler(SystemChannels.platform_views, (_) async => null);
    t.binding.defaultBinaryMessenger.setMockMethodCallHandler(alertChannel, (c) async {
      alerts.add(c);
      return c.method == 'show' ? answer : null;
    });
    t.view.physicalSize = const Size(1170, 5400);
    t.view.devicePixelRatio = 3;
    addTearDown(t.view.reset);
    final s = FakeServer(view(over)), m = await ready(s);
    await t.pumpWidget(NavikontApp(m));
    await t.pumpAndSettle();
    return s;
  }

  SystemBar bar(WidgetTester t, String part) => t.widget<SystemBar>(find.byWidgetPredicate((w) => w is SystemBar && w.params.containsKey(part)).last);
  const ios = TargetPlatformVariant({TargetPlatform.iOS});

  testWidgets('system bars switch tabs and go back', (t) async {
    await open(t, {'nextAction': 'BASELINE_DIARY', 'diaries': [openDiary()]});
    bar(t, 'tabs').onTap(1);
    await t.pumpAndSettle();
    expect(bar(t, 'title').params['title'], 'Planım');
    expect(bar(t, 'title').params.containsKey('back'), isFalse);
    bar(t, 'tabs').onTap(0);
    await t.pumpAndSettle();
    await t.tap(find.text('Günlüğe devam et'));
    await t.pumpAndSettle();
    expect(bar(t, 'title').params['title'], 'Başlangıç günlüğü');
    expect(find.text('Hızlı kayıt ekle'), findsOneWidget);
    bar(t, 'back').onTap(-1);
    await t.pumpAndSettle();
    expect(bar(t, 'title').params['title'], 'Ana Sayfa');
    expect(bar(t, 'title').params.containsKey('back'), isFalse);
    expect(find.text('Günlüğe devam et'), findsOneWidget);
    expect(find.text('Hızlı kayıt ekle'), findsOneWidget);
  }, variant: ios);

  testWidgets('the diary is sent only after the system alert is confirmed', (t) async {
    final s = await open(t, {'nextAction': 'BASELINE_DIARY', 'diaries': [openDiary()]});
    await t.tap(find.text('Günlüğe devam et'));
    await t.pumpAndSettle();
    await t.tap(find.text('Kayıtlarımı gözden geçirdim'));
    await t.pumpAndSettle();
    for (final a in [null, 'review']) {
      answer = a;
      await t.tap(find.text('Günlüğü tamamla ve gönder'));
      await t.pumpAndSettle();
      expect((alerts.last.arguments as Map)['message'], Copy.submitConfirm);
      expect(s.commands, isEmpty);
    }
    answer = 'send';
    await t.tap(find.text('Günlüğü tamamla ve gönder'));
    await t.pumpAndSettle();
    expect(s.commands, hasLength(1));
    expect(find.text(Copy.submitted), findsOneWidget);
  }, variant: ios);

  testWidgets('no answer is preselected and the wheel returns nothing when cancelled', (t) async {
    await open(t, {'nextAction': 'BASELINE_DIARY', 'diaries': [openDiary()]});
    await t.tap(find.text('Günlüğe devam et'));
    await t.pumpAndSettle();
    await t.tap(find.text('İşedim'));
    await t.pumpAndSettle();
    expect(t.widgetList<ChoiceTile<String>>(find.byType(ChoiceTile<String>)).where((c) => c.selected), isEmpty);
    // a field keeps its visible edge and its label for VoiceOver
    expect(t.widgetList<TextField>(find.byType(TextField)).every((f) => f.decoration != null), isTrue);
    expect(find.bySemanticsLabel('Sıkışma hissi (isteğe bağlı)'), findsWidgets);
    await t.tap(find.text('Daha önce oldu'));
    await t.pumpAndSettle();
    await t.tap(find.text('Tarih ve saat seç'));
    await t.pumpAndSettle();
    expect(find.byType(CupertinoDatePicker), findsOneWidget);
    await t.tap(find.text('İptal').last);
    await t.pumpAndSettle();
    expect(find.text('Tarih ve saat seç'), findsOneWidget);
    await t.tap(find.text('Tarih ve saat seç'));
    await t.pumpAndSettle();
    await t.tap(find.text('Tamam'));
    await t.pumpAndSettle();
    expect(find.text('Tarih ve saat seç'), findsNothing);
  }, variant: ios);

  testWidgets('large text, labels and contrast', (t) async {
    final handle = t.ensureSemantics();
    t.platformDispatcher.textScaleFactorTestValue = 2;
    addTearDown(t.platformDispatcher.clearTextScaleFactorTestValue);
    await open(t, {'nextAction': 'START_APPLICATION'});
    expect(t.takeException(), isNull);
    await expectLater(t, meetsGuideline(iOSTapTargetGuideline));
    await expectLater(t, meetsGuideline(labeledTapTargetGuideline));
    await expectLater(t, meetsGuideline(textContrastGuideline));
    handle.dispose();
  }, variant: ios);
}
