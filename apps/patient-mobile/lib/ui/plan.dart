import 'package:material_ui/material_ui.dart';
import '../copy.dart';
import 'common.dart';

class PlanTab extends StatelessWidget {
  const PlanTab({super.key});
  @override
  Widget build(BuildContext context) {
    final m = Model.of(context), v = m.view, p = v['plan'] as Map, status = p['status'] as Map?, now = p['current'] as Map?, next = p['upcoming'] as Map?, decisions = v['decisions'] as List;
    return PageBody(children: [
      ...statusNotices(m),
      if (status == null) Panel(title: 'Planınız', cover: v['block'] == null ? Scene.morning : null, children: const [Text('Doktorunuz tarafından yayımlanmış bir planınız yok.')]) else Panel(title: status['title'], children: [Text('${status['text']}')]),
      if (p['teachback'] != null) Notice('${p['teachback']['text']}', title: '${p['teachback']['title']}', color: warn),
      if (now != null)
        Panel(title: 'Geçerli plan • Sürüm ${now['version']}', children: [
          if (now['currentIntervalMinutes'] != null) Fact('İşeme aralığı', '${now['currentIntervalMinutes']} dakika'),
          if (now['daytimeWindow'] != null) Fact('Gündüz dönemi', '${now['daytimeWindow']}'),
          if ('${now['preparation'] ?? ''}'.isNotEmpty) Fact('Hazırlık', '${now['preparation']}'),
          if ('${now['rules'] ?? ''}'.isNotEmpty) Fact('Ne zaman yardım istemelisiniz?', '${now['rules']}'),
          _PlanDates(start: dateText(now['effectiveAt']), review: dateText(now['reviewDueAt'])),
          Fact('Onaylayan', '${now['approvedBy']}'),
        ]),
      if (next != null) Panel(title: 'Henüz başlamayan plan • Sürüm ${next['version']}', children: [Fact('Plan başlangıç tarihi', dateText(next['effectiveAt'])), const Text('Bu plan geçerli olarak gösterilene kadar uygulanmaz.')]),
      if ((v['permittedSkills'] as List).isNotEmpty) Panel(title: 'Size açılan beceriler', children: [for (final s in v['permittedSkills']) Text(skillNames[s] ?? '')]),
      if (decisions.isNotEmpty)
        Panel(title: 'Doktorunuzun mesajları', children: [
          for (final d in decisions) ...[
            Text('${d['doctor']} · ${dateText(d['published_at'])}', style: const TextStyle(color: muted)),
            if (d['branch'] != null) ...[
              Text('${d['branch']['title']}', style: const TextStyle(fontWeight: FontWeight.w600)),
              for (final t in d['branch']['text'] as List) Text('$t'),
            ],
            Text('${d['patient_message']}'),
            if (d['d4'] != null) Text('${d['d4']}'),
          ],
        ]),
      if ((p['previous'] as List).isNotEmpty) Panel(title: 'Önceki planlar', children: [for (final x in p['previous']) Text('Sürüm ${x['version']} · ${dateText(x['effectiveAt'])} · Geçerli değil')]),
    ]);
  }
}

class _PlanDates extends StatelessWidget {
  const _PlanDates({required this.start, required this.review});
  final String start, review;

  @override
  Widget build(BuildContext context) => Stack(children: [
    const Positioned(top: 21, bottom: 21, left: 20, width: 2, child: ColoredBox(color: Color(0xffc4dbd9))),
    Column(spacing: 18, children: [
      Row(spacing: 12, children: [
        Pictogram(moduleTints[2]!),
        Expanded(child: Fact('Plan başlangıç tarihi', start)),
      ]),
      Row(spacing: 12, children: [
        const Pictogram((icon: Icons.forum_outlined, background: Color(0xffdef3ef), foreground: accent)),
        Expanded(child: Fact('Klinik gözden geçirme tarihi', review)),
      ]),
    ]),
  ]);
}
