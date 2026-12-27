import 'dart:convert';
import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';
import 'package:navikont_patient/copy.dart';
import 'package:navikont_patient/main.dart';
import 'package:navikont_patient/ui/visuals.dart';
import 'support.dart';

void main() {
  Future<FakeServer> home(WidgetTester t, [Map<String, dynamic> changes = const {}]) async {
    final s = FakeServer(
      view({
        'nextAction': 'BASELINE_DIARY',
        'diaries': [openDiary()],
        ...changes,
      }),
    );
    final m = await ready(s);
    await t.pumpWidget(NavikontApp(m));
    await t.pumpAndSettle();
    return s;
  }

  Future<void> tap(WidgetTester t, String label) async {
    final target = find.text(label);
    await Scrollable.ensureVisible(t.element(target), alignment: .5);
    await t.pumpAndSettle();
    await t.tap(target);
    await t.pumpAndSettle();
  }

  testWidgets('home shortcut uses the active diary, without starting another one', (t) async {
    final s = await home(t);
    await tap(t, 'Sıvı içtim');
    expect(s.commands, isEmpty);
    await tap(t, 'Şimdi oldu');
    await tap(t, 'Bilmiyorum');
    await tap(t, 'Kaydet');
    expect(s.commands.single.url.path, endsWith('/diary-sessions/$session/events'));
    expect(jsonDecode(s.commands.single.body)['type'], 'FLUID');
    expect(find.text('Günlüğe devam et'), findsOneWidget);
  });

  testWidgets('no shortcuts before opening a diary or during a hold', (t) async {
    await home(t, {'diaries': []});
    expect(find.text('Günlüğü başlat'), findsOneWidget);
    expect(find.text('Hızlı kayıt ekle'), findsNothing);
    await t.pumpWidget(const SizedBox());
    await home(t, {'nextAction': 'SAFETY_HOLD', 'block': 'SAFETY_HOLD'});
    expect(find.text(Copy.notEmergency), findsOneWidget);
    expect(find.byType(SceneCover), findsNothing);
    expect(find.text('Hızlı kayıt ekle'), findsNothing);
  });

  testWidgets('at 320 points and double type the shortcuts form accessible rows', (t) async {
    final semantics = t.ensureSemantics();
    t.view.physicalSize = const Size(320, 2800);
    t.view.devicePixelRatio = 1;
    t.platformDispatcher.textScaleFactorTestValue = 2;
    addTearDown(t.view.reset);
    addTearDown(t.platformDispatcher.clearTextScaleFactorTestValue);
    await home(t);
    for (final label in eventNames.values) {
      expect(find.text(label), findsOneWidget);
    }
    expect(t.getTopLeft(find.text('İşedim')).dy, lessThan(t.getTopLeft(find.text('Sıvı içtim')).dy));
    expect(t.takeException(), isNull);
    await expectLater(t, meetsGuideline(androidTapTargetGuideline));
    await expectLater(t, meetsGuideline(labeledTapTargetGuideline));
    semantics.dispose();
  });

  testWidgets('reduced motion shows final count bars immediately, no score or missing-to-zero conversion', (t) async {
    await t.pumpWidget(
      const MaterialApp(
        home: MediaQuery(
          data: MediaQueryData(disableAnimations: true),
          child: Scaffold(
            body: Column(
              children: [
                SceneCover(Scene.coast),
                RecordBars({'voids': 4, 'fluids': 2}),
              ],
            ),
          ),
        ),
      ),
    );
    expect(t.widgetList<TweenAnimationBuilder<double>>(find.byType(TweenAnimationBuilder<double>)).every((a) => a.duration == Duration.zero), isTrue);
    expect(t.widgetList<FractionallySizedBox>(find.byType(FractionallySizedBox)).map((b) => b.widthFactor), [1.0, .5]);
    expect(find.text('—'), findsOneWidget);
    expect(find.text('0'), findsNothing);
  });
}
