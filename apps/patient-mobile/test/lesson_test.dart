import 'dart:convert';
import 'package:crypto/crypto.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:material_ui/material_ui.dart';
import 'package:navikont_patient/data/api.dart';
import 'package:navikont_patient/ui/common.dart';
import 'package:navikont_patient/ui/learn.dart';
import 'package:navikont_patient/ui/lesson_player.dart';
import 'support.dart';

const demo = bool.fromEnvironment('PRESENTATION') && bool.hasEnvironment('LESSON_PREVIEWS');
const track = LessonTrack('Deneme', 'VIDEO', [(text: 'Bir.', scene: 'book'), (text: 'İki.', scene: 'moon')]);

void main() {
  test('published metadata is independent of presentation and never selects a local asset', () {
    final podcast = {
      'locale': 'tr-TR',
      'title': 'Giriş',
      'duration': 3000,
      'bytes': 1024,
      'sha256': 'a' * 64,
      'starts': [0, 1500],
      'captions': ['İlk.', 'Son.'],
      'asset': 'unused.wav',
    };
    final lesson = {'key': 'M1-D1', 'version': 3, 'syntheticPreview': false, 'podcast': podcast};
    final track = LessonTrack.forLesson('M1-D1', lesson).single;
    expect(track.recording!.asset, isNull);
    expect(track.cues.last.text, 'Son.');
    expect(LessonTrack.forLesson('M1-D1', {...lesson, 'syntheticPreview': true}), isEmpty);
    final preview = LessonTrack.forLesson('M1-D1', {...lesson, 'version': 1, 'syntheticPreview': true});
    expect(preview.single.recording!.digest, podcast['sha256']);
    expect(
      LessonTrack.forLesson('M1-D1', {
        ...lesson,
        'podcast': {
          ...podcast,
          'starts': [0, 0],
        },
      }),
      isEmpty,
    );
  });

  test('public audio resolves against the API origin without sending a session token', () async {
    final bytes = Uint8List(128), digest = sha256.convert(bytes).toString();
    final api = Api(
      'https://app.invalid',
      client: MockClient((r) async {
        if (r.url.path.endsWith('/podcast')) {
          expect(r.headers['authorization'], 'Bearer t');
          return json({'url': '/podcasts/M1-D1.wav', 'sha256': digest, 'version': 1});
        }
        expect(r.url.toString(), 'https://app.invalid/podcasts/M1-D1.wav');
        expect(r.headers.containsKey('authorization'), isFalse);
        return http.Response.bytes(bytes, 200);
      }),
    )..token = 't';
    expect(await api.podcast(episode, 'M1-D1', 1, digest, bytes.length), bytes);
  });

  test('published audio requires HTTPS, matching version and exact bytes without passing the bearer to storage', () async {
    final server = FakeServer(view()), bytes = List<int>.filled(128, 1);
    final digest = sha256.convert(bytes).toString();
    var version = 1, url = 'https://media.invalid/recording', downloads = 0;
    server.onCommand = (r) {
      if (r.url.host == 'test') {
        expect(r.headers['authorization'], 'Bearer t');
        return json({'url': url, 'sha256': digest, 'version': version});
      }
      expect(r.headers.containsKey('authorization'), isFalse);
      downloads++;
      return http.Response.bytes(bytes, 200);
    };
    final api = server.api..token = 't';
    Future<Uint8List> load() => api.podcast(episode, 'M1-D1', 1, digest, bytes.length);
    expect(await load(), bytes);
    bytes[0] = 7;
    await expectLater(load(), throwsFormatException);
    version = 2;
    await expectLater(load(), throwsException);
    version = 1;
    url = 'http://media.invalid/recording';
    await expectLater(load(), throwsException);
    expect(downloads, 2);
  });

  test('media is limited to matching synthetic episodes and content versions', () {
    const lesson = {'key': 'M1-D1', 'version': 1, 'syntheticPreview': true};
    expect(LessonTrack.forLesson('M1-D1', {...lesson, 'version': 2}), isEmpty);
    expect(LessonTrack.forLesson('M1-D1', {...lesson, 'syntheticPreview': false}), isEmpty);
    expect(LessonTrack.forLesson('M1-D2', lesson), isEmpty);
    expect(LessonTrack.forLesson('M1-D1', lesson), hasLength(demo ? 2 : 0));
    if (demo) {
      final tracks = [
        for (final key in ['M1-D1', 'M1-D2', 'M1-D3', 'M2-PREP', 'M4-CORE']) ...LessonTrack.forLesson(key, {...lesson, 'key': key}),
      ];
      expect(tracks.where((t) => t.video), hasLength(5));
      expect(tracks.where((t) => !t.video), hasLength(4));
      expect(tracks.every((t) => t.cues.isNotEmpty), isTrue);
      for (final track in tracks.where((t) => t.recording != null)) {
        final recording = track.recording!;
        expect(track.video, isFalse);
        expect(recording.starts.length, track.cues.length);
        for (final (i, start) in recording.starts.indexed) {
          expect(recording.cueAt(start), i);
          if (i > 0) expect(recording.cueAt(start - 1), i - 1);
        }
        expect(recording.cueAt(recording.duration), track.cues.length - 1);
      }
    }
  });

  testWidgets('silent captions work without a voice; seeking to the end is not completion', (t) async {
    t.view.physicalSize = const Size(390, 844);
    t.view.devicePixelRatio = 1;
    addTearDown(t.view.reset);
    var finished = 0;
    await t.pumpWidget(
      MaterialApp(
        theme: theme(),
        home: LessonPlayer(track: track, onFinished: () => finished++),
      ),
    );
    await t.tap(find.byTooltip('Oynat'));
    await t.pumpAndSettle();
    expect(find.textContaining('Türkçe ses başlatılamadı'), findsOneWidget);
    await t.tap(find.byTooltip('Sessiz izle'));
    await t.pumpAndSettle();
    await t.tap(find.byTooltip('Sonraki cümle'));
    await t.pumpAndSettle();
    expect(find.text('İki.'), findsOneWidget);
    await t.tap(find.byTooltip('Oynat'));
    await t.pump(const Duration(seconds: 2));
    await t.pumpAndSettle();
    expect(finished, 0);
    await t.tap(find.byTooltip('Tekrar oynat'));
    await t.pump(const Duration(seconds: 2));
    await t.pump(const Duration(seconds: 2));
    await t.pumpAndSettle();
    expect(finished, 1);
    await t.ensureVisible(find.text('Anlatım metni'));
    await t.pumpAndSettle();
    await t.tap(find.text('Anlatım metni'));
    await t.pumpAndSettle();
    await t.ensureVisible(find.text('Bir.'));
    await t.pumpAndSettle();
    await t.tap(find.text('Bir.'));
    await t.pumpAndSettle();
    expect(find.text('1 / 2 cümle'), findsOneWidget);
  });

  testWidgets('reader keeps the required check and manual submission on a narrow phone', (t) async {
    t.view.physicalSize = const Size(320, 680);
    t.view.devicePixelRatio = 1;
    addTearDown(t.view.reset);
    final server = FakeServer(view())
      ..onCommand = (r) => r.method == 'GET'
          ? json({
              'key': 'M1-D1',
              'title': 'Başlangıç',
              'version': 1,
              'syntheticPreview': true,
              'blocks': [
                {'type': 'heading', 'text': 'İlk konu'},
                {'type': 'text', 'text': 'Başlangıç metni.\n\n• Örnek'},
                {'type': 'heading', 'text': 'Son konu'},
                {'type': 'check', 'text': 'Anladım'},
              ],
            })
          : json({'id': 'ok'});
    await t.pumpWidget(
      Model(
        model: await ready(server),
        child: MaterialApp(theme: theme(), home: const Scaffold()),
      ),
    );
    Navigator.of(t.element(find.byType(Scaffold))).push(MaterialPageRoute<void>(builder: (_) => const ContentPage('M1-D1')));
    await t.pumpAndSettle();
    Future<void> tap(Finder finder) async {
      await t.ensureVisible(finder);
      await t.pumpAndSettle();
      await t.tap(finder);
      await t.pumpAndSettle();
    }

    if (demo) {
      const channel = MethodChannel('flutter_tts');
      final messenger = TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger;
      messenger.setMockMethodCallHandler(channel, (_) async => 1);
      addTearDown(() => messenger.setMockMethodCallHandler(channel, null));
      await tap(find.text('Podcast'));
      final player = t.widget<LessonPlayer>(find.byType(LessonPlayer));
      if (player.track.recording == null) {
        await tap(find.byTooltip('Oynat'));
        expect(find.byTooltip('Tekrar oynat'), findsOneWidget);
      } else {
        // Native WAV playback is exercised by integration_test/lesson_media_test.dart.
        expect(find.textContaining('0:00 / ${player.track.duration}'), findsOneWidget);
        player.onFinished();
      }
      await tap(find.byType(BackButton));
    }
    await tap(find.byTooltip('Yazıyı büyüt'));
    expect(t.widget<Text>(find.text('Örnek')).style?.fontSize, 21);
    await tap(find.text('Konular'));
    await tap(find.text('Son konu').last);
    expect(t.widget<ActionButton>(find.byType(ActionButton)).enabled, isFalse);
    expect(server.commands, isEmpty);
    await tap(find.text('Anladım'));
    await tap(find.text('Devam et'));
    expect(jsonDecode(server.commands.single.body)['modality'], demo ? 'AUDIO' : 'TEXT');
  });
}
