import 'package:material_ui/material_ui.dart';
import '../copy.dart';
import '../data/commands.g.dart';
import 'common.dart';
import 'help.dart';
import 'lesson_reader.dart';

const moduleTitles = {1: 'Aşırı aktif mesaneyi anlamak', 2: 'Mesane günlüğüne hazırlık', 3: 'Planınızı anlamak', 4: 'Ani sıkışma becerisi'};
List<String> contentKeys(int module, List<dynamic> permitted) => switch (module) {
      1 => ['M1-D1', 'M1-D2', 'M1-D3', 'M1-D3-S08'],
      2 => ['M2-PREP'],
      3 => ['M3-PLAN', 'M3-D13'],
      4 => ['M4-CORE', if (permitted.contains('PFM_CONTRACTION')) 'M4-PFM', for (final s in permitted) if ('$s'.startsWith('ADJ_')) 'M4-$s'],
      _ => const [],
    };

class ModulePage extends StatelessWidget {
  const ModulePage(this.module, {super.key});
  final int module;
  @override
  Widget build(BuildContext context) {
    final v = Model.of(context).view;
    if (v.isEmpty || v['modules']['M$module'] != true) return const ClosedPage();
    final c = v['completion'][module == 2 ? 'm2prep' : 'm$module'] as Map, seen = v['exposures'] as List, keys = contentKeys(module, v['permittedSkills']);
    final items = [for (final i in v['understanding'] as List) if (i['module'] == module) i], open = [for (final i in items) if (i['resolved'] != true) '${i['id']}'];
    final next = keys.where((k) => !seen.contains(k)).firstOrNull;
    return AppScaffold(title: moduleTitles[module]!,
      body: PageBody(children: [
        ModuleOverview(module: module, keys: keys, seen: seen),
        if (c['ok'] == true) const Notice('Bu bölüm tamamlandı. İçeriği istediğiniz zaman yeniden inceleyebilirsiniz.'),
        Panel(title: 'İçerik', children: [
          for (final (i, k) in keys.indexed)
            ListTile(
              contentPadding: EdgeInsets.zero,
              leading: k == next
                ? const Pictogram((icon: Icons.bookmark_rounded, foreground: accent, background: Color(0xffdef3ef)))
                : Icon(seen.contains(k) ? Icons.menu_book_rounded : Icons.book_outlined, color: muted),
              title: Text(lessonTitles[k] ?? 'Bölüm ${i + 1}'),
              subtitle: Text('Bölüm ${i + 1}  ·  ${seen.contains(k) ? 'İncelendi' : 'Henüz incelenmedi'}'),
              trailing: Icon(chevron),
              onTap: () => push(context, ContentPage(k)),
            ),
          if (next != null) FilledButton(onPressed: () => push(context, ContentPage(next)), child: const Text('Devam et')),
        ]),
        if (items.isNotEmpty)
          Panel(title: 'Bilgi kontrolü', children: [
            Text(open.isEmpty ? 'Tüm sorular yanıtlandı.' : '${open.length} soru yanıt bekliyor. Bu kontrol bir sınav değildir ve puanlanmaz.'),
            if (open.isNotEmpty) FilledButton(onPressed: next == null ? () => push(context, QuizPage(module: module, ids: open)) : null, child: const Text('Bilgi kontrolüne geç')),
          ]),
        if (module == 4) Panel(title: 'Güvenli prova', children: [const Text('Bu yalnız bir provadır; gerçek bir sıkışma oluşturmanız istenmiyor.'), FilledButton(onPressed: next == null ? () => push(context, const SimulationPage()) : null, child: const Text('Provaya başla'))]),
      ]),
    );
  }
}

class ClosedPage extends StatelessWidget {
  const ClosedPage({super.key});
  @override
  Widget build(BuildContext context) => AppScaffold(title: '', body: const PageBody(children: [Notice('Bu bölüm şu anda açık değil. Güncel durumunuz Ana Sayfa’da.')]));
}

class ContentPage extends StatefulWidget {
  const ContentPage(this.contentKey, {super.key});
  final String contentKey;
  @override
  State<ContentPage> createState() => _ContentPageState();
}

class _ContentPageState extends State<ContentPage> {
  late Future<Map<String, dynamic>> _load = Model.read(context).content(widget.contentKey);
  final Set<int> _checked = {};
  String _modality = 'TEXT';
  @override
  Widget build(BuildContext context) => FutureBuilder(
        future: _load,
        builder: (context, s) {
          final blocks = (s.data?['blocks'] as List?) ?? const [];
          final checks = [for (final (i, b) in blocks.indexed) if (b['type'] == 'check') i];
          return AppScaffold(title: 'Eğitim',
            body: PageBody(children: [
              if (s.connectionState != ConnectionState.done) const Loader(),
              if (s.hasError) ...[Notice(errorText(s.error!), color: stop), OutlinedButton(onPressed: () => setState(() => _load = Model.read(context).content(widget.contentKey)), child: const Text('Yeniden dene'))],
              if (s.hasData) LessonReader(
                data: s.data!,
                contentKey: widget.contentKey,
                onPlayed: (type) => _modality = type,
              ),
              if (checks.isNotEmpty)
                Panel(children: [
                  for (final i in checks)
                    CheckTile(label: '${blocks[i]['text']}', value: _checked.contains(i), onChanged: (on) => setState(() => on ? _checked.add(i) : _checked.remove(i))),
                ]),
              if (s.hasData && blocks.isNotEmpty)
                ActionButton(widget.contentKey == 'M1-D3-S08' ? 'Onayla ve bilgi kontrolüne geç' : 'Devam et', enabled: _checked.length == checks.length, () async {
                  await Model.read(context).run(Cmd.recordExposure(contentKey: widget.contentKey, modality: _modality,
                    contentVersion: s.data?['podcast'] == null ? null : s.data?['version']));
                  if (context.mounted) Navigator.pop(context);
                }),
            ]),
          );
        },
      );
}

class QuizPage extends StatefulWidget {
  const QuizPage({super.key, required this.module, required this.ids});
  final int module;
  final List<String> ids;
  @override
  State<QuizPage> createState() => _QuizPageState();
}

class _QuizPageState extends State<QuizPage> {
  int _at = 0;
  int? _choice;
  Map<String, dynamic>? _result;
  @override
  Widget build(BuildContext context) {
    final m = Model.of(context), all = (m.view['understanding'] as List?) ?? const [];
    final item = _at < widget.ids.length ? all.where((i) => i['id'] == widget.ids[_at]).firstOrNull : null;
    final solved = _result?['resolved'] == true;
    return AppScaffold(title: 'Bilgi kontrolü',
      body: PageBody(children: [
        if (_at >= widget.ids.length) ...[const Notice('Yanıtlarınız kaydedildi.'), FilledButton(onPressed: () => Navigator.pop(context), child: const Text('Kapat'))] else if (item == null) const Notice('Bu soru şu anda açık değil.', color: warn) else ...[
          Text('Soru ${_at + 1} / ${widget.ids.length}', style: const TextStyle(color: muted)),
          Panel(children: [
            Choices<int>(label: '${item['text']}', options: {for (final (i, o) in (item['options'] as List).indexed) i: '$o'}, value: _choice, onChanged: (c) => setState(() {
                  if (!solved) {
                    _choice = c;
                    _result = null;
                  }
                })),
            if (_result != null) Notice('${_result!['explanation'] ?? ''}', title: solved ? 'Yanıtınız doğru' : 'Bilgiyi gözden geçirip yeniden yanıtlayın', color: solved ? accent : warn),
            if (!solved) ActionButton('Yanıtla', enabled: _choice != null && _result == null, () async {
              final r = await m.run(Cmd.answerUnderstanding(itemId: '${item['id']}', selectedIndex: _choice!));
              if (mounted) setState(() => _result = r);
            }) else FilledButton(onPressed: () => setState(() {
                  _at++;
                  _choice = null;
                  _result = null;
                }), child: const Text('Devam et')),
          ]),
        ],
      ]),
    );
  }
}

class SimulationPage extends StatefulWidget {
  const SimulationPage({super.key});
  @override
  State<SimulationPage> createState() => _SimulationPageState();
}

class _SimulationPageState extends State<SimulationPage> {
  late Future<List<dynamic>> _load = Model.read(context).simulation();
  final List<Map<String, dynamic>> _answers = [];
  int _at = 0;
  String? _choice; // option index, or index:adjunct when the clinician enabled one
  bool? _ok;
  bool _done = false;

  @override
  Widget build(BuildContext context) => FutureBuilder(
        future: _load,
        builder: (context, s) => AppScaffold(title: 'Güvenli prova',
          body: PageBody(children: [
            if (s.connectionState != ConnectionState.done) const Loader(),
            if (s.hasError) ...[Notice(errorText(s.error!), color: stop), OutlinedButton(onPressed: () => setState(() => _load = Model.read(context).simulation()), child: const Text('Yeniden dene'))],
            if (_done) ...[const Notice('Provanız kaydedildi.'), FilledButton(onPressed: () => Navigator.pop(context), child: const Text('Kapat'))] else if (s.hasData) ..._node(context, s.data!),
            OutlinedButton(onPressed: () => push(context, const SafetyInfoPage()), child: const Text('Provayı bırak ve yardımı aç')),
          ]),
        ),
      );

  List<Widget> _node(BuildContext context, List<dynamic> nodes) {
    final n = nodes[_at] as Map, taught = [for (final x in Model.of(context).view['permittedSkills'] as List) if ('$x'.startsWith('ADJ_')) '$x'];
    final options = <String, String>{};
    for (final (i, o) in (n['options'] as List).indexed) {
      // the source placeholder "Dynamic component instruction" stands for the technique the clinician enabled
      if (n['code'] == 'SIM-A07' && i == 0) {
        for (final a in taught) {
          options['0:$a'] = skillNames[a] ?? a;
        }
      } else {
        options['$i'] = '$o';
      }
    }
    return [
      Text('Adım ${_at + 1} / ${nodes.length}', style: const TextStyle(color: muted)),
      Panel(children: [
        Choices<String>(label: '${n['prompt']}', options: options, value: _choice, onChanged: (c) => setState(() {
              if (_ok != true) {
                _choice = c;
                _ok = null;
              }
            })),
        if (_ok == true) Notice('${n['feedback']}'),
        if (_ok == false) const Notice('Yanıtınızı gözden geçirip yeniden seçin.', color: warn),
        if (_ok != true)
          FilledButton(
              onPressed: _choice == null ? null : () => setState(() {
                    final parts = _choice!.split(':');
                    _ok = (n['accept'] as List).contains(int.parse(parts[0]));
                    _answers.add({'node': n['code'], 'choice': int.parse(parts[0]), if (parts.length > 1) 'adjunct': parts[1]});
                  }),
              child: const Text('Seç'))
        else if (_at + 1 < nodes.length)
          FilledButton(onPressed: () => setState(() {
                _at++;
                _choice = null;
                _ok = null;
              }), child: const Text('Devam et'))
        else
          ActionButton('Provayı kaydet', () async {
            // only the settled answer of each step is sent; the server decides whether the rehearsal is complete
            final last = {for (final a in _answers) a['node']: a}.values.toList();
            final r = await Model.read(context).run(Cmd.submitSimulation(answers: last));
            if (!mounted) return;
            setState(() {
              _done = r['complete'] == true;
              if (!_done) {
                _at = 0;
                _choice = null;
                _ok = null;
                _answers.clear();
              }
            });
          }),
      ]),
    ];
  }
}
