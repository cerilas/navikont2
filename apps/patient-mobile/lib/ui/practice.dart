import 'package:material_ui/material_ui.dart';
import '../copy.dart';
import '../data/commands.g.dart';
import 'common.dart';
import 'help.dart';

void _done(BuildContext c) {
  final messenger = ScaffoldMessenger.of(c);
  Navigator.pop(c);
  messenger.showSnackBar(const SnackBar(content: Text(Copy.received)));
}

class _Difficulties extends StatelessWidget {
  const _Difficulties(this.selected, this.onChanged);
  final Set<String> selected;
  final VoidCallback onChanged;
  @override
  Widget build(BuildContext context) => Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        const Text('Nerede zorlandınız? (isteğe bağlı)', style: TextStyle(fontWeight: FontWeight.w600)),
        const SizedBox(height: 8),
        for (final (i, d) in Copy.difficulties.indexed)
          CheckTile(label: d, value: selected.contains(d), first: i == 0, last: i == Copy.difficulties.length - 1, onChanged: (on) {
            on ? selected.add(d) : selected.remove(d);
            onChanged();
          }),
      ]);
}

String? _join(Set<String> s, TextEditingController note) => [...s, if (note.text.trim().isNotEmpty) note.text.trim()].join(' ').trim().isEmpty ? null : [...s, if (note.text.trim().isNotEmpty) note.text.trim()].join(' ');

class SummaryPage extends StatefulWidget {
  const SummaryPage({super.key});
  @override
  State<SummaryPage> createState() => _SummaryPageState();
}

class _SummaryPageState extends State<SummaryPage> {
  String? _plan, _urgency, _skill;
  final _hard = <String>{};
  final _note = TextEditingController();
  @override
  void dispose() {
    _note.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final m = Model.of(context), due = m.view['application']?['due'] as Map?;
    return AppScaffold(title: due?['kind'] == 'WEEKLY' ? 'Haftalık uygulama özeti' : 'Günlük uygulama özeti',
      body: PageBody(children: [
        if (due == null) const Notice('Şu anda beklenen bir özet yok.') else ...[
          const Text(Copy.summaryIntro),
          if (due['kind'] == 'WEEKLY') Fact('Dönem', 'Gün ${due['from']}–${due['to']}'),
          Panel(children: [
            Choices<String>(label: 'Güncel planınızı uygulayabildiniz mi?', options: answers4, value: _plan, onChanged: (x) => setState(() => _plan = x)),
            Choices<String>(label: 'Doğal ani sıkışma yaşadınız mı?', options: answers3, value: _urgency, onChanged: (x) => setState(() {
                  _urgency = x;
                  if (x != 'YES') _skill = null;
                })),
            if (_urgency == 'YES') Choices<String>(label: 'Öğrendiğiniz beceriyi kullandınız mı?', options: skillUse, value: _skill, onChanged: (x) => setState(() => _skill = x)),
            _Difficulties(_hard, () => setState(() {})),
            Field('Kısa not (isteğe bağlı)', _note, lines: 2),
          ]),
          ActionButton('Kaydet', () async {
            await m.run(Cmd.recordSummary(planApplied: _plan, urgency: _urgency, skillUse: _skill, difficulty: _join(_hard, _note)));
            if (context.mounted) _done(context);
          }),
        ],
      ]),
    );
  }
}

class SelectedEventPage extends StatefulWidget {
  const SelectedEventPage({super.key});
  @override
  State<SelectedEventPage> createState() => _SelectedEventPageState();
}

class _SelectedEventPageState extends State<SelectedEventPage> {
  final _context = TextEditingController(), _course = TextEditingController(), _note = TextEditingController();
  String? _skill;
  @override
  void dispose() {
    for (final c in [_context, _course, _note]) {
      c.dispose();
    }
    super.dispose();
  }

  @override
  Widget build(BuildContext context) => AppScaffold(title: 'Doğal ani sıkışma olayı',
        body: PageBody(children: [
          const Text(Copy.eventIntro),
          Panel(children: [
            Field('Nerede, ne yapıyordunuz? (isteğe bağlı)', _context),
            Choices<String>(label: 'Beceriyi kullandınız mı?', options: skillUse, value: _skill, onChanged: (x) => setState(() => _skill = x)),
            Field('Sıkışma hissi nasıl seyretti? (isteğe bağlı)', _course),
            Field('Not (isteğe bağlı)', _note, lines: 2),
          ]),
          ActionButton('Kaydet', () async {
            await Model.read(context).run(Cmd.recordSelectedEvent(context: orNull(_context), skillUse: _skill == null ? null : skillUse[_skill], sensationCourse: orNull(_course), note: orNull(_note)));
            if (context.mounted) _done(context);
          }),
          TextButton(onPressed: () => Navigator.pop(context), child: const Text('Bu kaydı atla')),
        ]),
      );
}

/// Row 598. The server decides whether the pre-approved step may be offered; the patient decides whether to take it.
class StepCheckPage extends StatefulWidget {
  const StepCheckPage({super.key});
  @override
  State<StepCheckPage> createState() => _StepCheckPageState();
}

class _StepCheckPageState extends State<StepCheckPage> {
  String? _q1, _q2, _q3;
  Map<String, dynamic>? _r;
  @override
  Widget build(BuildContext context) {
    final m = Model.of(context), r = _r;
    return AppScaffold(title: 'Haftalık plan kontrolü',
      body: PageBody(children: [
        if (r == null) ...[
          Panel(children: [
            Choices<String>(label: Copy.step1, options: answers4, value: _q1, onChanged: (x) => setState(() => _q1 = x)),
            Choices<String>(label: Copy.step2, options: answers3, value: _q2, onChanged: (x) => setState(() => _q2 = x)),
            Choices<String>(label: Copy.step3, options: answers3, value: _q3, onChanged: (x) => setState(() => _q3 = x)),
          ]),
          ActionButton('Kaydet', () async {
            final x = await m.run(Cmd.checkStep(q1: _q1, q2: _q2, q3: _q3));
            if (mounted) setState(() => _r = x);
          }),
        ] else if (r['eligible'] == true)
          Panel(title: 'Doktorunuzun önceden onayladığı sonraki aralık', children: [
            Fact('Sonraki aralık', '${r['nextIntervalMinutes']} dakika'),
            ActionButton('${r['nextIntervalMinutes']} dakikaya geç', () async {
              await m.run(Cmd.activateStep(checkId: r['id']));
              if (context.mounted) _done(context);
            }),
            OutlinedButton(onPressed: () => Navigator.pop(context), child: const Text('Şimdilik mevcut aralıkta kal')),
          ])
        else
          Panel(title: 'Mevcut aralığınız değişmedi', children: [
            const Text('Yanıtlarınız kaydedildi. Güncel planınızı uygulamaya devam edin.'),
            if (r['offerHelp'] == true) FilledButton(onPressed: () => push(context, const RequestPage(kind: 'SAFETY', title: 'Yeni güvenlik belirtisi', text: Copy.safety)), child: const Text('Yardım yollarını aç')),
            OutlinedButton(onPressed: () => Navigator.pop(context), child: const Text('Kapat')),
          ]),
      ]),
    );
  }
}
