// Run with a local preview pack and a device with a Turkish system voice.
import 'package:flutter_test/flutter_test.dart';
import 'package:integration_test/integration_test.dart';
import 'package:material_ui/material_ui.dart';
import 'package:navikont_patient/ui/lesson_player.dart';
import 'package:navikont_patient/ui/platform.dart';

void main() {
  IntegrationTestWidgetsFlutterBinding.ensureInitialized();
  testWidgets('recorded podcasts and narrated animation advance captions and pause', (t) async {
    final tracks = [
      for (final key in ['M1-D1', 'M1-D2', 'M1-D3', 'M4-CORE'])
        ...LessonTrack.forLesson(key, {
          'key': key,
          'version': 1,
          'syntheticPreview': true,
        }).where((track) => !track.video || key == 'M1-D1'),
    ];
    expect(tracks.where((track) => track.recording != null), hasLength(4));
    expect(tracks.where((track) => track.video), hasLength(1));
    for (final track in tracks) {
      await t.pumpWidget(
        MaterialApp(
          theme: theme(),
          home: LessonPlayer(key: ValueKey(track.title), track: track, onFinished: () => fail('Playback must not skip to the end')),
        ),
      );
      await t.pumpAndSettle();
      await t.tap(find.byTooltip('Oynat'));
      for (var i = 0; i < 100 && find.text(track.cues[1].text).evaluate().isEmpty; i++) {
        await t.pump(const Duration(milliseconds: 120));
        expect(find.textContaining('Türkçe ses başlatılamadı'), findsNothing);
        expect(find.textContaining('Ses kaydı açılamadı'), findsNothing);
      }
      expect(find.text(track.cues[1].text), findsOneWidget);
      await t.tap(find.byTooltip('Duraklat'));
      await t.pumpAndSettle();
      expect(find.byTooltip('Oynat'), findsOneWidget);
      if (track.recording == null) continue;
      await t.tap(find.byTooltip('Sonraki cümle'));
      await t.pumpAndSettle();
      expect(find.text(track.cues[2].text), findsOneWidget);
      await t.tap(find.byTooltip('Oynat'));
      await t.pump(const Duration(milliseconds: 550));
      await t.tap(find.byTooltip('Duraklat'));
      await t.pumpAndSettle();
      expect(find.text(track.cues[2].text), findsOneWidget);
      if (track == tracks.first) {
        await t.ensureVisible(find.text('Anlatım metni'));
        await t.tap(find.text('Anlatım metni'));
        await t.pumpAndSettle();
        final last = find.text(track.cues.last.text);
        await t.ensureVisible(last);
        await t.pumpAndSettle();
        await t.tap(last);
        await t.pumpAndSettle();
        await t.tap(find.byTooltip('Oynat'));
        for (var i = 0; i < 60 && find.byTooltip('Tekrar oynat').evaluate().isEmpty; i++) {
          await t.pump(const Duration(milliseconds: 120));
        }
        expect(find.byTooltip('Tekrar oynat'), findsOneWidget);
      }
    }
  }, skip: !const bool.fromEnvironment('PRESENTATION') || const String.fromEnvironment('LESSON_PREVIEWS') == '');
}
