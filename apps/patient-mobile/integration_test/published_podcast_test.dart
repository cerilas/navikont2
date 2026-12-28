import 'dart:convert';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:integration_test/integration_test.dart';
import 'package:material_ui/material_ui.dart';
import 'package:navikont_patient/ui/common.dart';
import 'package:navikont_patient/ui/learn.dart';
import '../test/support.dart';

void main() {
  IntegrationTestWidgetsFlutterBinding.ensureInitialized();
  testWidgets('published lessons use verified WAVs without presentation flags', (t) async {
    expect(const bool.fromEnvironment('PRESENTATION'), isFalse);
    final package = jsonDecode(await rootBundle.loadString('assets/podcasts/podcasts.json')) as Map<String, dynamic>;
    expect(package.length, 4);
    for (final entry in package.entries) {
      final key = entry.key, podcast = entry.value;
      final bytes = await rootBundle.load('assets/podcasts/$key.wav');
      final server = FakeServer(view());
      var downloads = 0;
      var sentToken = false;
      server.onCommand = (request) {
        if (request.url.host == 'media.invalid') {
          sentToken |= request.headers.containsKey('authorization');
          downloads++;
          return http.Response.bytes(bytes.buffer.asUint8List(bytes.offsetInBytes, bytes.lengthInBytes), 200);
        }
        if (request.url.path.endsWith('/podcast')) {
          return json({'url': 'https://media.invalid/audio.wav', 'version': 3, 'sha256': podcast['sha256']});
        }
        return json({
          'key': key,
          'version': 3,
          'syntheticPreview': false,
          'podcast': podcast,
          'title': podcast['title'],
          'blocks': [
            {'type': 'text', 'text': 'Örnek metin'},
          ],
        });
      };
      await t.pumpWidget(
        Model(
          key: ValueKey(key),
          model: await ready(server),
          child: MaterialApp(theme: theme(), home: ContentPage(key)),
        ),
      );
      await t.pumpAndSettle();
      expect(downloads, 0);
      await t.tap(find.text('Podcast'));
      await t.pumpAndSettle();
      expect(find.textContaining('önizleme'), findsNothing);
      await t.tap(find.byTooltip('Oynat'));
      final second = find.text(podcast['captions'][1]);
      for (var i = 0; i < 100 && second.evaluate().isEmpty; i++) {
        await t.pump(const Duration(milliseconds: 120));
        expect(find.textContaining('Ses kaydı açılamadı'), findsNothing);
      }
      expect(second, findsOneWidget);
      await t.tap(find.byTooltip('Duraklat'));
      await t.pumpAndSettle();
      expect(downloads, 1);
      expect(sentToken, isFalse);
      expect(server.commands, isEmpty);
    }
    await t.pumpWidget(const SizedBox());
  }, skip: !const bool.fromEnvironment('TEST_PUBLISHED_PODCASTS'));
}
