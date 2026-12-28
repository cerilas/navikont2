import 'package:material_ui/material_ui.dart';
import 'common.dart';
import 'lesson_player.dart';

const lessonTitles = {
  'M1-D1': 'Mesaneyi ve belirtileri anlamak',
  'M1-D2': 'Davranışsal tedaviyi anlayalım',
  'M1-D3': 'Tedavide kim, ne yapar?',
  'M1-D3-S08': 'Devam etmeye hazır mısınız?',
  'M2-PREP': 'Mesane günlüğüne hazırlık',
  'M3-PLAN': 'Kişisel başlangıç planınız',
  'M3-D13': 'Kişisel başlangıç planınızı incelediniz',
  'M4-CORE': 'Sıkışmayla baş etme becerileri',
  'M4-PFM': 'Size öğretilmiş kas becerisi',
  'M4-ADJ_SIT': 'Sabit yüzeye oturma',
  'M4-ADJ_TOES': 'Ayak parmaklarını kıvırma',
  'M4-ADJ_HEEL': 'Oturarak topuğu zemine bastırma',
  'M4-ADJ_CROSS': 'Oturarak bacak çaprazlama',
};

Scene _scene(int module) => switch (module) {
  2 || 3 => Scene.notebook,
  4 => Scene.morning,
  _ => Scene.coast,
};

class ModuleOverview extends StatelessWidget {
  const ModuleOverview({super.key, required this.module, required this.keys, required this.seen});
  final int module;
  final List<String> keys;
  final List<dynamic> seen;

  @override
  Widget build(BuildContext context) {
    final count = keys.where(seen.contains).length;
    final tint = moduleTints[module]!;
    return Panel(
      cover: _scene(module),
      children: [
        Text('$count / ${keys.length} bölüm incelendi', style: const TextStyle(fontWeight: FontWeight.w600)),
        Row(
          spacing: 6,
          children: [
            for (final k in keys)
              Expanded(
                child: Container(
                  height: 6,
                  decoration: BoxDecoration(
                    color: seen.contains(k) ? tint.foreground : tint.background,
                    borderRadius: BorderRadius.circular(4),
                  ),
                ),
              ),
          ],
        ),
      ],
    );
  }
}

class _Section {
  _Section(this.heading);
  final String? heading;
  final paragraphs = <String>[];
  final anchor = GlobalKey();
}

/// Only change layout and whitespace; keep the original order and the separate confirmations.
List<_Section> _sections(List blocks) {
  final sections = <_Section>[];
  for (final b in blocks) {
    final text = (b['text'] as String).trim();
    if (b['type'] == 'check' || text.isEmpty || text == '|') continue;
    if (b['type'] == 'heading') {
      sections.add(_Section(text));
      continue;
    }
    if (sections.isEmpty) sections.add(_Section(null));
    for (final part in text.split(RegExp(r'\n\s*\n|\n(?=\s*•)'))) {
      if (part.trim().isNotEmpty) sections.last.paragraphs.add(part.trim().replaceAll(RegExp(r'\s+'), ' '));
    }
  }
  return sections;
}

class LessonReader extends StatefulWidget {
  const LessonReader({super.key, required this.contentKey, required this.data, required this.onPlayed});
  final String contentKey;
  final Map<String, dynamic> data;
  final ValueChanged<String> onPlayed;
  @override
  State<LessonReader> createState() => _LessonReaderState();
}

class _LessonReaderState extends State<LessonReader> {
  late final blocks = widget.data['blocks'] as List;
  late final sections = _sections(blocks);
  late final tracks = LessonTrack.forLesson(widget.contentKey, widget.data);
  late final words = blocks.fold<int>(0, (n, b) => n + '${b['text']}'.split(RegExp(r'\s+')).length);
  bool large = false;

  Future<void> open(LessonTrack track) async {
    final recording = track.recording;
    final model = Model.read(context);
    final episode = model.episodeId;
    await Navigator.of(context).push<void>(
      MaterialPageRoute(
        builder: (_) => LessonPlayer(
          track: track,
          onFinished: () => widget.onPlayed(track.type),
          download: recording?.digest == null
              ? null
              : () => model.api.podcast(episode!, widget.contentKey, widget.data['version'], recording!.digest!, recording.bytes!),
        ),
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    final module = int.parse(widget.contentKey[1]);
    final tint = moduleTints[module]!;
    final theme = Theme.of(context).textTheme;
    final preview = widget.data['syntheticPreview'] == true;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      spacing: 14,
      children: [
        Panel(
          cover: _scene(module),
          children: [
            Text(
              'Modül $module   ·   ${(words / 170).ceil()} dk okuma',
              style: theme.bodySmall?.copyWith(color: tint.foreground, fontWeight: FontWeight.w600),
            ),
            Semantics(
              header: true,
              child: Text(widget.data['title'], style: theme.titleLarge?.copyWith(fontSize: 25, letterSpacing: -.55)),
            ),
            if (preview) Text('Test önizlemesi: bu içerik klinik onay almamıştır.', style: theme.bodySmall?.copyWith(color: warn)),
            if (tracks.isNotEmpty) ...[
              for (final track in tracks)
                Material(
                  color: tint.background,
                  borderRadius: BorderRadius.circular(16),
                  child: ListTile(
                    contentPadding: const EdgeInsets.symmetric(horizontal: 12, vertical: 3),
                    shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(16)),
                    leading: Icon(track.video ? Icons.ondemand_video_rounded : Icons.headphones_rounded, color: tint.foreground),
                    title: Text(
                      track.video ? 'Kısa animasyon' : 'Podcast',
                      style: TextStyle(fontWeight: FontWeight.w700, color: tint.foreground),
                    ),
                    subtitle: Text(
                      [if (track.title != widget.data['title']) track.title, track.duration.replaceAll(' ', '\u00a0')].join(' · '),
                      style: theme.bodySmall?.copyWith(color: ink),
                    ),
                    trailing: Icon(Icons.play_circle_fill_rounded, size: 30, color: tint.foreground),
                    onTap: () => open(track),
                  ),
                ),
            ],
          ],
        ),
        if (sections.isNotEmpty)
          Row(
            children: [
              if (sections.length > 1)
                Expanded(
                  child: PopupMenuButton<int>(
                    tooltip: 'Konuya git',
                    position: PopupMenuPosition.under,
                    itemBuilder: (_) => [for (final (i, s) in sections.indexed) PopupMenuItem(value: i, child: Text(s.heading ?? 'Giriş'))],
                    onSelected: (i) {
                      final target = sections[i].anchor.currentContext;
                      if (target != null) {
                        Scrollable.ensureVisible(
                          target,
                          alignment: .12,
                          duration: MediaQuery.disableAnimationsOf(context) ? Duration.zero : const Duration(milliseconds: 280),
                        );
                      }
                    },
                    child: const SizedBox(
                      height: 48,
                      child: Row(
                        spacing: 8,
                        children: [
                          Icon(Icons.format_list_bulleted_rounded, color: accent),
                          Flexible(
                            child: Text(
                              'Konular',
                              style: TextStyle(color: accent, fontWeight: FontWeight.w600),
                            ),
                          ),
                          Icon(Icons.expand_more_rounded, color: accent),
                        ],
                      ),
                    ),
                  ),
                )
              else
                const Spacer(),
              IconButton.filledTonal(
                isSelected: large,
                tooltip: large ? 'Normal yazı boyutu' : 'Yazıyı büyüt',
                onPressed: () => setState(() => large = !large),
                icon: Icon(large ? Icons.text_decrease_rounded : Icons.text_increase_rounded),
              ),
            ],
          ),
        for (final section in sections)
          Panel(
            key: section.anchor,
            children: [
              if (section.heading != null)
                Semantics(
                  header: true,
                  child: Text(
                    section.heading!,
                    style: theme.titleMedium?.copyWith(fontSize: large ? 24 : 21, color: tint.foreground),
                  ),
                ),
              for (final (i, text) in section.paragraphs.indexed)
                _Paragraph(text, lead: i == 0 && text.length < 175 && section.paragraphs.length > 1, large: large, tint: tint),
            ],
          ),
      ],
    );
  }
}

class _Paragraph extends StatelessWidget {
  const _Paragraph(this.text, {required this.lead, required this.large, required this.tint});
  final String text;
  final bool lead, large;
  final Tint tint;
  @override
  Widget build(BuildContext context) {
    final style = TextStyle(
      fontSize: large ? 21 : 17,
      height: 1.55,
      letterSpacing: -.15,
      color: ink,
      fontWeight: lead ? FontWeight.w600 : FontWeight.w400,
    );
    if (text.startsWith('•')) {
      return Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        spacing: 10,
        children: [
          Text('•', style: style.copyWith(color: tint.foreground)),
          Expanded(child: Text(text.substring(1).trimLeft(), style: style)),
        ],
      );
    }
    return Text(text, style: style);
  }
}
