import 'dart:async';
import 'dart:convert';
import 'dart:io';
import 'dart:typed_data';
import 'package:flutter_tts/flutter_tts.dart';
import 'package:just_audio/just_audio.dart';
import 'package:material_ui/material_ui.dart';
import 'common.dart';
import 'lesson_scene.dart';

typedef Cue = ({String text, String scene});

class PodcastRecording {
  PodcastRecording.fromJson(Map<String, dynamic> data, {bool published = false})
    : asset = published ? null : data['asset'] as String,
      digest = published ? data['sha256'] as String : null,
      bytes = published ? data['bytes'] as int : null,
      starts = List<int>.from(data['starts']),
      duration = data['duration'];
  final String? asset, digest;
  final int? bytes;
  final List<int> starts;
  final int duration;

  int cueAt(int ms) => starts.lastIndexWhere((start) => start <= ms).clamp(0, starts.length - 1);
  static String clock(int ms) {
    final seconds = ms ~/ 1000;
    return '${seconds ~/ 60}:${(seconds % 60).toString().padLeft(2, '0')}';
  }
}

class LessonTrack {
  const LessonTrack(this.title, this.type, this.cues, {this.recording});
  final String title, type;
  final List<Cue> cues;
  final PodcastRecording? recording;
  bool get video => type == 'VIDEO';
  String get duration {
    if (recording != null) return PodcastRecording.clock(recording!.duration);
    final words = cues.fold<int>(0, (total, cue) => total + cue.text.split(' ').length);
    final seconds = (words * 60 / 135).ceil();
    return seconds < 60 ? 'yaklaşık $seconds sn' : 'yaklaşık ${(seconds / 60).round()} dk';
  }

  // Only the local presentation may use embedded previews. Published podcasts come from the API.
  static const _source = String.fromEnvironment('LESSON_PREVIEWS');
  static final _tracks = _decode();
  static Map<String, dynamic> _decode() {
    if (const bool.fromEnvironment('dart.vm.product') || !const bool.fromEnvironment('PRESENTATION') || _source.isEmpty) return {};
    try {
      return jsonDecode(utf8.decode(zlib.decode(base64Decode(_source))));
    } on Exception {
      return {};
    }
  }

  static List<LessonTrack> forLesson(String key, Map<String, dynamic> data) {
    if (data['key'] != key || data['version'] is! int || data['version'] < 1) return [];
    final preview = data['syntheticPreview'] == true && data['version'] == 1;
    if (data['syntheticPreview'] == false || (preview && data['podcast'] != null)) {
      final p = data['podcast'];
      if (p is! Map<String, dynamic> ||
          p['locale'] != 'tr-TR' ||
          p['title'] is! String ||
          p['sha256'] is! String ||
          !RegExp(r'^[a-f0-9]{64}$').hasMatch(p['sha256']) ||
          p['bytes'] is! int ||
          p['bytes'] <= 44 ||
          p['bytes'] > 16 * 1024 * 1024 ||
          p['duration'] is! int ||
          p['captions'] is! List ||
          p['starts'] is! List) {
        return [];
      }
      final starts = p['starts'] as List, captions = p['captions'] as List;
      if (starts.isEmpty || starts.first != 0 || starts.length != captions.length) return [];
      for (final (i, start) in starts.indexed) {
        if (start is! int ||
            start >= p['duration'] ||
            (i > 0 && start <= starts[i - 1]) ||
            captions[i] is! String ||
            (captions[i] as String).trim().isEmpty) {
          return [];
        }
      }
      return [
        LessonTrack(p['title'], 'AUDIO', [
          for (final text in captions) (text: text as String, scene: 'audio'),
        ], recording: PodcastRecording.fromJson(p, published: true)),
      ];
    }
    if (!preview) return [];
    return [
      for (final track in _tracks[key] ?? [])
        LessonTrack(track['title'], track['type'], [
          for (final c in track['cues']) (text: c['text'] as String, scene: c['scene'] as String),
        ], recording: track['recording'] == null ? null : PodcastRecording.fromJson(track['recording'])),
    ];
  }
}

/// Narration and captions use the same sentence. No personal fields are sent to the speech engine.
class LessonPlayer extends StatefulWidget {
  const LessonPlayer({super.key, required this.track, required this.onFinished, this.download});
  final LessonTrack track;
  final VoidCallback onFinished;
  final Future<Uint8List> Function()? download;
  @override
  State<LessonPlayer> createState() => _LessonPlayerState();
}

class _LessonPlayerState extends State<LessonPlayer> with WidgetsBindingObserver {
  final _tts = FlutterTts();
  AudioPlayer? _audio;
  Future<void>? _loading;
  Directory? _temporary;
  bool get _published => _recording?.digest != null;
  int _position = 0;
  bool _recordingUnavailable = false;
  PodcastRecording? get _recording => widget.track.recording;
  final _player = GlobalKey();
  final _played = <int>{};
  int _index = 0, _generation = 0;
  bool _playing = false, _finished = false, _silent = false, _failed = false;
  List<Cue> get _cues => widget.track.cues;

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
  }

  Future<void> _prepare() async {
    await _tts.awaitSpeakCompletion(true);
    if (await _tts.setLanguage('tr-TR') != 1) throw StateError('tr-TR');
    if (Platform.isAndroid) {
      final voices = await _tts.getVoices as List;
      final offline = voices.where((v) => v['locale'] == 'tr-TR' && '${v['network_required']}' == '0').firstOrNull;
      if (offline == null || await _tts.setVoice({'name': offline['name'], 'locale': 'tr-TR'}) != 1) throw StateError('tr-TR');
    } else if (Platform.isIOS) {
      await _tts.setIosAudioCategory(IosTextToSpeechAudioCategory.playback, [], IosTextToSpeechAudioMode.spokenAudio);
    }
    await _tts.setSpeechRate(.45);
  }

  Future<void> _stopVoice() async {
    try {
      await _tts.stop();
    } on Exception {
      // The transcript remains usable without a speech engine.
    }
  }

  void _pause({int? at}) {
    _generation++;
    if (_recording == null) {
      unawaited(_stopVoice());
    } else {
      unawaited(_audio?.pause());
    }
    setState(() {
      _playing = false;
      if (at != null) {
        _index = at;
        _position = _recording?.starts[at] ?? 0;
        _finished = false;
      }
    });
  }

  Future<void> _loadRecording(AudioPlayer audio, PodcastRecording recording) async {
    if (recording.asset != null) {
      await audio.setAsset(recording.asset!).timeout(const Duration(seconds: 10));
      return;
    }
    final bytes = await widget.download!();
    if (!mounted) return;
    final directory = await Directory.systemTemp.createTemp('navikont-audio-');
    try {
      final wav = await File('${directory.path}/podcast.wav').writeAsBytes(bytes);
      if (!mounted) return;
      await audio.setFilePath(wav.path).timeout(const Duration(seconds: 10));
      if (mounted) _temporary = directory;
    } finally {
      if (_temporary != directory) await directory.delete(recursive: true);
    }
  }

  // The WAV is continuous: only seek on start/resume, never between captions.
  Future<void> _playRecording(PodcastRecording recording, bool Function() active) async {
    final audio = _audio ??= AudioPlayer(handleInterruptions: false);
    if (audio.duration == null) {
      _loading ??= _loadRecording(audio, recording).whenComplete(() => _loading = null);
      await _loading;
      if (active()) setState(() => _recordingUnavailable = false);
    }
    if (!active()) return;
    await audio.setVolume(_silent ? 0 : 1);
    if (!active()) return;
    await audio.seek(Duration(milliseconds: _position));
    if (!active()) return;
    final positions = Timer.periodic(const Duration(milliseconds: 100), (_) {
      if (!active()) return;
      final ms = audio.position.inMilliseconds.clamp(_position, recording.duration);
      final next = recording.cueAt(ms);
      if (next > _index && !_silent) _played.add(_index);
      setState(() {
        _position = ms;
        _index = next;
      });
    });
    try {
      await audio.play();
      if (!active()) return;
      if (audio.processingState != ProcessingState.completed) {
        _pause();
        return;
      }
      await audio.pause();
      if (!active()) return;
      if (!_silent) _played.add(_index);
      if (_played.length == _cues.length) widget.onFinished();
      setState(() {
        _position = recording.duration;
        _index = _cues.length - 1;
        _finished = true;
        _playing = false;
      });
    } finally {
      positions.cancel();
    }
  }

  Future<void> _play() async {
    if (_playing) return;
    final run = ++_generation;
    bool active() => mounted && run == _generation;
    setState(() {
      if (_finished) _position = _index = 0;
      _finished = _failed = false;
      _playing = true;
    });
    try {
      if (_recording != null && !(_silent && _recordingUnavailable)) {
        await _playRecording(_recording!, active);
        return;
      }
      if (!_silent) await _prepare().timeout(const Duration(seconds: 5));
      while (active()) {
        final cue = _cues[_index];
        if (_silent) {
          await Future<void>.delayed(Duration(milliseconds: 1100 + cue.text.split(' ').length * 450));
        } else {
          final result = await _tts.speak(cue.text, focus: true).timeout(const Duration(seconds: 50));
          if (result != 1) throw StateError('speech');
        }
        if (!active()) return;
        if (!_silent || widget.track.video) _played.add(_index);
        if (_index == _cues.length - 1) {
          if (_played.length == _cues.length) widget.onFinished();
          setState(() {
            _finished = true;
            _playing = false;
          });
          return;
        }
        setState(() {
          _index++;
          _position = _recording?.starts[_index] ?? 0;
        });
      }
    } catch (_) {
      if (!active()) return;
      _pause();
      setState(() {
        _failed = true;
        _recordingUnavailable = _recording != null;
      });
    }
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    if (_playing && state != AppLifecycleState.resumed) _pause();
  }

  @override
  void dispose() {
    _generation++;
    WidgetsBinding.instance.removeObserver(this);
    if (_recording == null) unawaited(_stopVoice());
    unawaited(_disposeRecording());
    super.dispose();
  }

  Future<void> _disposeRecording() async {
    await _audio?.dispose();
    await _temporary?.delete(recursive: true);
  }

  @override
  Widget build(BuildContext context) {
    final track = widget.track, cue = _cues[_index], theme = Theme.of(context).textTheme;
    final play = _playing
        ? 'Duraklat'
        : _finished
        ? 'Tekrar oynat'
        : 'Oynat';
    return AppScaffold(
      title: track.video ? 'Kısa animasyon' : 'Podcast',
      body: PageBody(
        children: [
          Panel(
            key: _player,
            children: [
              Text(track.title, style: theme.titleMedium),
              Text(
                _recording == null
                    ? '${_silent ? "Altyazılı" : "Sesli"} önizleme  ·  ${track.duration}'
                    : '${_published ? "Podcast" : "Podcast önizlemesi"}  ·  ${PodcastRecording.clock(_position)} / ${track.duration}',
                style: theme.bodySmall?.copyWith(color: muted),
              ),
              LessonScene(scene: cue.scene, playing: _playing),
              LinearProgressIndicator(
                value: _playing && _loading != null
                    ? null
                    : _finished
                    ? 1
                    : _recording == null
                    ? _index / _cues.length
                    : _position / _recording!.duration,
                semanticsLabel: 'Anlatım ilerlemesi',
                color: accent,
                backgroundColor: const Color(0xffdbeae9),
                minHeight: 5,
                borderRadius: BorderRadius.circular(6),
              ),
              Row(
                mainAxisAlignment: MainAxisAlignment.spaceEvenly,
                children: [
                  IconButton(
                    tooltip: 'Önceki cümle',
                    onPressed: _index > 0 ? () => _pause(at: _index - 1) : null,
                    icon: const Icon(Icons.skip_previous_rounded),
                  ),
                  IconButton.filled(
                    tooltip: play,
                    style: IconButton.styleFrom(backgroundColor: accent, foregroundColor: Colors.white, minimumSize: const Size.square(58)),
                    onPressed: _playing ? _pause : _play,
                    icon: Icon(
                      _playing
                          ? Icons.pause_rounded
                          : _finished
                          ? Icons.replay_rounded
                          : Icons.play_arrow_rounded,
                      size: 32,
                    ),
                  ),
                  IconButton(
                    tooltip: 'Sonraki cümle',
                    onPressed: _index + 1 < _cues.length ? () => _pause(at: _index + 1) : null,
                    icon: const Icon(Icons.skip_next_rounded),
                  ),
                ],
              ),
              Row(
                children: [
                  Expanded(
                    child: Text('${_index + 1} / ${_cues.length} cümle', style: theme.bodySmall?.copyWith(color: muted)),
                  ),
                  IconButton(
                    tooltip: _silent ? 'Sesi aç' : 'Sessiz izle',
                    onPressed: () {
                      _pause();
                      setState(() {
                        _silent = !_silent;
                        _failed = false;
                      });
                    },
                    icon: Icon(_silent ? Icons.volume_off_outlined : Icons.volume_up_outlined),
                  ),
                ],
              ),
              if (_failed)
                Notice(
                  _recording != null
                      ? 'Ses kaydı açılamadı. Tekrar deneyin veya sesi kapatıp altyazıyla devam edin.'
                      : 'Türkçe ses başlatılamadı. Cihazınızda Türkçe sesin yüklü olduğunu kontrol edin veya sesi kapatıp altyazıyla devam edin.',
                  color: warn,
                ),
              Text(cue.text, style: const TextStyle(fontSize: 18, height: 1.5)),
            ],
          ),
          Panel(
            children: [
              ExpansionTile(
                title: const Text('Anlatım metni'),
                tilePadding: EdgeInsets.zero,
                shape: const Border(),
                collapsedShape: const Border(),
                children: [
                  for (final (i, c) in _cues.indexed)
                    ListTile(
                      selected: i == _index,
                      selectedTileColor: const Color(0xffe7f5f0),
                      shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(12)),
                      title: Text(c.text, style: const TextStyle(height: 1.5)),
                      onTap: () {
                        _pause(at: i);
                        Scrollable.ensureVisible(_player.currentContext!, alignment: .12);
                      },
                    ),
                ],
              ),
            ],
          ),
        ],
      ),
    );
  }
}
