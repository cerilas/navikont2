import 'package:material_ui/material_ui.dart';
import '../copy.dart';
import '../data/commands.g.dart';
import 'common.dart';

const _delivery = {'RECORDED': 'Kaydedildi, ekibe teslimi doğrulanmadı', 'DELIVERED': 'Ekibe ulaştı', 'FAILED': 'Teslim edilemedi'};
const _kinds = {'CLINICAL': 'Klinik yardım', 'TECHNICAL': 'Teknik destek', 'PLAN_QUESTION': 'Plan veya tedavi sorusu', 'CORRECTION': 'Kayıt düzeltme', 'PAUSE': 'Ara verme', 'WITHDRAW': 'Programdan ayrılma'};

/// Always reachable, also signed out or offline. No phone number is shown because none is approved.
class SafetyInfoPage extends StatelessWidget {
  const SafetyInfoPage({super.key});
  @override
  Widget build(BuildContext context) => AppScaffold(title: 'Yardım', body: const PageBody(children: [Panel(title: 'Yeni güvenlik belirtisi', children: [Text(Copy.safety)]), Notice(Copy.notEmergency, color: stop)]));
}

class HelpTab extends StatelessWidget {
  const HelpTab({super.key});
  @override
  Widget build(BuildContext context) {
    final m = Model.of(context), v = m.view, requests = v['requests'] as List, closed = v['state'] == 'CLOSED';
    Widget open(String label, Widget page) => OutlinedButton(onPressed: () => push(context, page), child: Text(label));
    return PageBody(children: [
      ...statusNotices(m),
      Panel(title: 'Klinik yardım', children: [
        const Text(Copy.clinicalHelp),
        FilledButton(onPressed: () => push(context, const RequestPage(kind: 'SAFETY', title: 'Yeni güvenlik belirtisi', text: Copy.safety)), child: const Text('Yeni güvenlik belirtisi')),
        open('Plan veya tedavi sorusu', const RequestPage(kind: 'PLAN_QUESTION', title: 'Plan veya tedavi sorusu', text: Copy.notEmergency)),
      ]),
      Panel(title: 'Teknik destek', children: [
        const Text(Copy.technicalHelp),
        open('Teknik sorun bildir', const RequestPage(kind: 'TECHNICAL', title: 'Teknik sorun bildir', text: '')),
        open('Hatalı kaydı bildir', const RequestPage(kind: 'CORRECTION', title: 'Hatalı kaydı bildir', text: 'Önceki kaydınız silinmez; düzeltme talebiniz doktorunuza iletilir.')),
      ]),
      if (!closed)
        Panel(title: 'Programa katılım', children: [
          open('Programa ara ver', const RequestPage(kind: 'PAUSE', title: 'Programa ara ver', text: 'Gönderdiğinizde yeni görevler hemen durur. Nasıl devam edileceğine doktorunuz karar verir.')),
          open('Programdan ayrılmak istiyorum', const RequestPage(kind: 'WITHDRAW', title: 'Programdan ayrılmak istiyorum', text: 'Gönderdiğinizde yeni görevler hemen durur. Kayıtlarınız korunur ve doktorunuz bilgilendirilir.')),
        ]),
      if (requests.isNotEmpty)
        Panel(title: 'Taleplerim', children: [
          for (final r in requests) ListTile(contentPadding: EdgeInsets.zero, title: Text(_kinds[r['kind']] ?? ''), subtitle: Text('${dateText(r['recorded_at'])}\n${r['resolution'] != null ? 'Yanıt: ${r['resolution']}' : _delivery[r['delivery']] ?? 'Durum bilinmiyor'}')),
        ]),
    ]);
  }
}

class RequestPage extends StatefulWidget {
  const RequestPage({super.key, required this.kind, required this.title, required this.text});
  final String kind;
  final String title;
  final String text;
  @override
  State<RequestPage> createState() => _RequestPageState();
}

class _RequestPageState extends State<RequestPage> {
  final _text = TextEditingController();
  bool _sent = false;
  @override
  void dispose() {
    _text.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) => AppScaffold(title: widget.title,
        body: PageBody(children: [
          if (_sent) ...[
            const Notice('Bildiriminiz Navikont’a kaydedildi. Bu, doktorunuzun bildirimi gördüğü anlamına gelmez. Durumunu Yardım bölümünde izleyebilirsiniz.', title: 'Kaydedildi'),
            const Notice(Copy.notEmergency, color: stop),
            FilledButton(onPressed: () => Navigator.pop(context), child: const Text('Kapat')),
          ] else ...[
            if (widget.text.isNotEmpty) Panel(children: [Text(widget.text)]),
            Field('Açıklamanız', _text, lines: 4, onChanged: () => setState(() {})),
            ActionButton(widget.kind == 'SAFETY' ? 'Güvenlik bildirimi gönder' : 'Gönder', enabled: _text.text.trim().isNotEmpty, () async {
              final t = _text.text.trim();
              await Model.read(context).run(widget.kind == 'SAFETY' ? Cmd.declareSafety(text: t) : Cmd.createRequest(kind: widget.kind, text: t));
              if (mounted) setState(() => _sent = true);
            }),
          ],
        ]),
      );
}
