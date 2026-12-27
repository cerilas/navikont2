import 'package:material_ui/material_ui.dart';
import '../copy.dart';
import '../data/commands.g.dart';
import 'common.dart';
import 'diary.dart';
import 'help.dart';

const _states = {'ACTIVE': 'Etkin', 'PATIENT_PAUSED': 'Ara verdiniz', 'CLINICAL_HOLD': 'Doktorunuz bekletti'};

/// One independent M7 support. Pausing it never touches the main plan or another support.
class OrderCard extends StatelessWidget {
  const OrderCard(this.o, {super.key});
  final Map<String, dynamic> o;
  @override
  Widget build(BuildContext context) {
    final m = Model.of(context), active = o['state'] == 'ACTIVE' && m.view['block'] == null && !DateTime.parse(o['startAt']).isAfter(m.now()), why = o['rationale'] as Map?;
    return Panel(title: '${components[o['component']]} desteği', children: [
      Fact('Durum', _states[o['state']] ?? 'Bilinmiyor'),
      if (o['mode'] == 'OBSERVE_ONLY') const Notice('Yalnız gözlem: bu kayıt için alışkanlığınızı değiştirmeniz istenmiyor.'),
      Fact('Amaç', '${o['purpose']}'),
      Fact('Doktorunuzun açıklaması', '${o['instruction']}'),
      // a benefit statement belongs to a behaviour change only, never to an observation task (M7-BR-026)
      if (o['mode'] == 'MODIFY' && why?['targetSymptom'] != null && '${why!['targetSymptom']}'.isNotEmpty) Text('Hedef belirti: ${why['targetSymptom']}. Yararı sınırlı ve kişiden kişiye değişkendir; kesin sonuç vaat edilmez.'),
      if (o['mode'] == 'MODIFY') const Text('Bu açıklama doktorunuzun sizin için onayladığı destek gerekçesinin hasta dilindeki özetidir. Uygulama klinik gerekçeyi kendi başına üretmez veya değiştirmez.'),
      Fact('Başlangıç', dateText(o['startAt'])),
      Fact('İnceleme', dateText(o['reviewAt'])),
      if (active) ...[
        FilledButton(onPressed: () => push(context, OrderEntryPage(o)), child: const Text('Kayıt ekle')),
        OutlinedButton(onPressed: () => push(context, OrderEntryPage(o, pause: true)), child: const Text('Bu desteğe ara ver')),
      ],
    ]);
  }
}

class OrderEntryPage extends StatefulWidget {
  const OrderEntryPage(this.o, {super.key, this.pause = false});
  final Map<String, dynamic> o;
  final bool pause;
  @override
  State<OrderEntryPage> createState() => _OrderEntryPageState();
}

class _OrderEntryPageState extends State<OrderEntryPage> {
  final _entry = TextEditingController(), _amount = TextEditingController();
  @override
  void dispose() {
    _entry.dispose();
    _amount.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) => AppScaffold(title: widget.pause ? 'Bu desteğe ara ver' : 'Kayıt ekle',
        body: PageBody(children: [
          if (widget.pause) const Text('Ana planınız ve diğer destekleriniz değişmez.'),
          Field(widget.pause ? 'Neden' : 'Kayıt', _entry, lines: 3, onChanged: () => setState(() {})),
          if (!widget.pause) Field('Miktar (isteğe bağlı)', _amount),
          ActionButton(widget.pause ? 'Ara ver' : 'Kaydet', enabled: _entry.text.trim().isNotEmpty, () async {
            final m = Model.read(context), id = '${widget.o['id']}', t = _entry.text.trim();
            await m.run(widget.pause ? Cmd.pauseSupport(orderId: id, reason: t) : Cmd.recordOrderEntry(orderId: id, entry: t, amount: orNull(_amount), occurredAt: m.now().toUtc().toIso8601String()));
            if (context.mounted) Navigator.pop(context);
          }),
        ]),
      );
}

class FinalPanel extends StatelessWidget {
  const FinalPanel({super.key});
  @override
  Widget build(BuildContext context) {
    final m = Model.of(context), v = m.view, d = diaryOf(m, 'FINAL');
    return Panel(title: 'Son değerlendirme', children: [
      Fact('Son günlük', d == null ? 'Başlamadı' : d['status'] == 'SUBMITTED' ? 'Gönderildi · ${durationText(d['recordedMs'])}' : 'Devam ediyor'),
      if (d?['status'] == 'SUBMITTED') const Text('Başlangıç günlüğünüz ayrı olarak korunur. Doktorunuzun son incelemesi bekleniyor.'),
      for (final i in v['measurements'] as List)
        ListTile(contentPadding: EdgeInsets.zero, title: Text('${i['code']}'), subtitle: Text(i['completed_at'] == null ? 'Yanıtınız bekleniyor' : 'Yanıtlandı'), trailing: i['completed_at'] == null ? Icon(chevron) : null, onTap: i['completed_at'] == null ? () => push(context, MeasurementPage(Map<String, dynamic>.from(i))) : null),
    ]);
  }
}

/// Renders only the items of the approved instrument. Unanswered items are sent as missing, never as zero.
class MeasurementPage extends StatefulWidget {
  const MeasurementPage(this.i, {super.key});
  final Map<String, dynamic> i;
  @override
  State<MeasurementPage> createState() => _MeasurementPageState();
}

class _MeasurementPageState extends State<MeasurementPage> {
  final Map<String, dynamic> _r = {};
  @override
  Widget build(BuildContext context) => AppScaffold(title: '${widget.i['code']} · ${widget.i['version']}',
        body: PageBody(children: [
          for (final q in widget.i['items'] as List)
            Panel(children: [
              if (q['options'] is List)
                Choices<int>(label: '${q['text']}', options: {for (final (n, o) in (q['options'] as List).indexed) n: '$o'}, value: _r['${q['id']}'], onChanged: (x) => setState(() => _r['${q['id']}'] = x))
              else
                Notice('Bu madde bu sürümde gösterilemiyor; yanıtsız olarak iletilecek.\n${q['text']}', color: warn),
            ]),
          ActionButton('Gönder', () async {
            await Model.read(context).run(Cmd.answerMeasurement(measurementId: '${widget.i['id']}', responses: _r));
            if (context.mounted) Navigator.pop(context);
          }),
        ]),
      );
}

/// Neutral offer: no preselection, and choosing starts nothing.
class ContinuationPanel extends StatelessWidget {
  const ContinuationPanel({super.key});
  static const _labels = {'INTERESTED': 'Katılmak istiyorum', 'LATER': 'Ertele', 'DECLINED': 'Katılmak istemiyorum'};
  @override
  Widget build(BuildContext context) {
    final m = Model.of(context), chosen = m.view['continuationOffer']['preference'];
    return Panel(title: 'Devam desteği teklifi', children: [
      const Text('Bu ayrı bir tekliftir. Tercihiniz yeni bir programı kendiliğinden başlatmaz.'),
      if (chosen != null) Fact('Kaydedilen tercihiniz', _labels[chosen] ?? ''),
      for (final l in _labels.entries) ActionButton(l.value, () => m.run(Cmd.setContinuationPreference(preference: l.key)), primary: false),
      OutlinedButton(onPressed: () => push(context, const RequestPage(kind: 'PLAN_QUESTION', title: 'Doktoruma soru sor', text: Copy.notEmergency)), child: const Text('Bilgi al veya doktoruma soru sor')),
    ]);
  }
}
