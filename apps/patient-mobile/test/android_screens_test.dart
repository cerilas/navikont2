// Writes the Android look to docs/evidence/screens when run with --dart-define=SCREENS=true. No device is involved.
import 'dart:io';
import 'dart:ui' as ui;
import 'package:flutter/rendering.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';
import 'package:navikont_patient/main.dart';
import 'package:navikont_patient/ui/visuals.dart';
import 'support.dart';

void main() {
  const on = bool.fromEnvironment('SCREENS');
  setUpAll(() async {
    if (!on) return;
    final dir = '${Platform.environment['FLUTTER_ROOT']}/bin/cache/artifacts/material_fonts';
    Future<ByteData> read(String f) async => ByteData.sublistView(await File('$dir/$f').readAsBytes());
    final roboto = FontLoader('Roboto');
    for (final w in ['Regular', 'Medium', 'Bold']) {
      roboto.addFont(read('Roboto-$w.ttf'));
    }
    await roboto.load();
    await (FontLoader('MaterialIcons')..addFont(read('MaterialIcons-Regular.otf'))).load();
  });

  testWidgets('android screens', skip: !on, (t) async {
    t.view.physicalSize = const Size(1236, 2745);
    t.view.devicePixelRatio = 3;
    t.view.padding = const FakeViewPadding(top: 72, bottom: 72);
    addTearDown(t.view.reset);
    // Decoding uses real engine work, not the widget test's simulated frame clock.
    await t.pumpWidget(const MaterialApp(home: SizedBox()));
    await t.runAsync(() => precacheImage(const AssetImage('assets/brand/navikont.png'), t.element(find.byType(ScaffoldMessenger))));
    for (final scene in [Scene.notebook, Scene.coast]) {
      await t.runAsync(() => precacheImage(AssetImage('assets/scenes/${scene.asset}.webp'), t.element(find.byType(ScaffoldMessenger))));
    }
    final s = FakeServer(view({'nextAction': 'BASELINE_DIARY', 'diaries': [openDiary()]})), m = await ready(s), key = GlobalKey();
    await t.pumpWidget(RepaintBoundary(key: key, child: NavikontApp(m)));
    await t.pumpAndSettle();
    Future<void> shot(String name) async {
      await t.pumpAndSettle();
      await t.runAsync(() async {
        final image = await (key.currentContext!.findRenderObject()! as RenderRepaintBoundary).toImage(pixelRatio: 2);
        final png = await image.toByteData(format: ui.ImageByteFormat.png);
        await File('../../docs/evidence/screens/android-$name.png').writeAsBytes(png!.buffer.asUint8List());
      });
    }

    Future<void> tap(String text) async {
      await t.ensureVisible(find.text(text).last);
      await t.pumpAndSettle();
      await t.tap(find.text(text).last);
      await t.pumpAndSettle();
    }

    await m.logout();
    await shot('giris');
    await tap('Giriş kartım var');
    await shot('kart');
    await t.tap(find.byType(BackButton));
    await t.pumpAndSettle();
    await m.login('hasta.x', 'test-code');
    await shot('ana-sayfa');
    await tap('Yardım');
    await shot('yardim');
    await tap('Ana Sayfa');
    await tap('Günlüğe devam et');
    await shot('gunluk');
    await tap('İşedim');
    await tap('Şimdi oldu');
    await tap('Ölçtüm');
    await shot('gunluk-kayit');
    await t.tap(find.byType(BackButton));
    await t.pumpAndSettle();
    await tap('Kayıtlarımı gözden geçirdim');
    await tap('Günlüğü tamamla ve gönder');
    await shot('gonderim-onayi');
  });
}
