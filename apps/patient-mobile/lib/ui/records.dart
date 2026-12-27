import 'package:material_ui/material_ui.dart';
import '../copy.dart';
import 'common.dart';
import 'diary.dart';

class RecordsTab extends StatelessWidget {
  const RecordsTab({super.key});
  @override
  Widget build(BuildContext context) {
    final m = Model.of(context), v = m.view, diaries = v['diaries'] as List, summaries = v['summaries'] as List;
    return PageBody(children: [
      ...statusNotices(m),
      if (diaries.isEmpty && summaries.isEmpty) const Panel(title: 'Kayıtlarınız', cover: Scene.notebook, children: [Text('Henüz kaydınız yok.')]),
      for (final d in diaries)
        Panel(title: diaryNames[d['purpose']], children: [
          Fact('Durum', d['status'] == 'SUBMITTED' ? 'Gönderildi · ${dateText(d['submittedAt'])}' : 'Devam ediyor'),
          Fact('Gerçek kayıt süresi', durationText(d['recordedMs'] ?? d['elapsedMs'])),
          if (d['status'] == 'OPEN' && v['block'] == null) FilledButton(onPressed: () => push(context, DiaryPage(d['purpose'])), child: const Text('Günlüğe devam et')),
          OutlinedButton(onPressed: () => push(context, DiaryRecordPage(Map<String, dynamic>.from(d))), child: const Text('Kayıtları görüntüle')),
        ]),
      if (summaries.isNotEmpty)
        Panel(title: 'Uygulama özetleri', children: [
          for (final s in summaries)
            ListTile(
              contentPadding: EdgeInsets.zero,
              leading: Pictogram(moduleTints[2]!),
              title: Text(s['kind'] == 'DAILY' ? 'Gün ${s['from_day']}' : 'Gün ${s['from_day']}–${s['to_day']}'),
              subtitle: Text('Plan: ${answers4[s['plan_applied']] ?? 'Yanıtsız'} · Ani sıkışma: ${answers3[s['urgency']] ?? 'Yanıtsız'}${s['urgency'] == 'YES' ? ' · Beceri: ${skillUse[s['skill_use']] ?? 'Yanıtsız'}' : ''}'),
            ),
        ]),
      const Text('Kayıt olmaması, olay yaşanmadığı anlamına gelmez.', style: TextStyle(color: muted)),
    ]);
  }
}

class DiaryRecordPage extends StatelessWidget {
  const DiaryRecordPage(this.d, {super.key});
  final Map<String, dynamic> d;
  @override
  Widget build(BuildContext context) => AppScaffold(title: diaryNames[d['purpose']]!,
        body: PageBody(children: [SummaryFacts(d), Panel(title: 'Kayıtlar', children: [for (final e in sortedEvents(d)) EventTile(e, sessionId: d['id'])])]),
      );
}
