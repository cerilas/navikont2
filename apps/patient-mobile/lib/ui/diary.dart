import 'package:material_ui/material_ui.dart';
import '../copy.dart';
import '../data/app_model.dart';
import '../data/commands.g.dart';
import 'common.dart';

Map<String, dynamic>? diaryOf(AppModel m, String purpose, {bool open = false}) => [for (final d in (m.view['diaries'] as List?) ?? const []) if (d['purpose'] == purpose && (!open || d['status'] == 'OPEN')) Map<String, dynamic>.from(d)].firstOrNull;

class DiaryEntryPanel extends StatelessWidget {
  const DiaryEntryPanel({super.key, required this.purpose, required this.m});
  final String purpose;
  final AppModel m;
  @override
  Widget build(BuildContext context) {
    final open = diaryOf(m, purpose, open: true);
    final allowed = m.view['block'] == null && (purpose == 'FINAL' ? m.view['modules']['M8'] == true : m.view['liveDiary'] == true);
    return Column(crossAxisAlignment: CrossAxisAlignment.stretch, spacing: 14, children: [
      Panel(title: diaryNames[purpose], next: true, cover: Scene.notebook, children: [
        if (open != null) _Elapsed(open['elapsedMs']),
        ActionButton(open == null ? 'Günlüğü başlat' : 'Günlüğe devam et', () async {
          if (open == null) await m.run(Cmd.startDiary(purpose: purpose));
          if (context.mounted) push(context, DiaryPage(purpose));
        }),
      ]),
      if (open != null && allowed) _QuickEntries(open['id']),
    ]);
  }
}

class _Elapsed extends StatelessWidget {
  const _Elapsed(this.ms);
  final int ms;
  @override
  Widget build(BuildContext context) => Row(spacing: 12, children: [
    const Pictogram((icon: Icons.schedule_rounded, foreground: accent, background: Color(0xffdef3ef))),
    Expanded(child: Fact('Kayıt süresi', durationText(ms))),
  ]);
}

/// Identical forms and save path from either entry point. No answers are prefilled.
class _QuickEntries extends StatelessWidget {
  const _QuickEntries(this.sessionId);
  final String sessionId;

  @override
  Widget build(BuildContext context) => Panel(title: 'Hızlı kayıt ekle', children: [
    LayoutBuilder(builder: (context, box) {
      final stacked = box.maxWidth < 290 || MediaQuery.textScalerOf(context).scale(15) > 17;
      Widget tile(String type) {
        final tint = eventTints[type]!;
        final icon = Icon(tint.icon, color: tint.foreground, size: 26);
        final label = Text(eventNames[type]!, textAlign: stacked ? TextAlign.start : TextAlign.center,
          style: const TextStyle(fontSize: 15, fontWeight: FontWeight.w600, height: 1.25, color: ink));
        return Semantics(
          button: true,
          child: Material(
            color: tint.background,
            borderRadius: BorderRadius.circular(isIos ? 18 : 22),
            clipBehavior: Clip.antiAlias,
            child: InkWell(
              onTap: () => push(context, EventPage(sessionId: sessionId, type: type)),
              child: Padding(
                padding: EdgeInsets.symmetric(horizontal: stacked ? 16 : 5, vertical: 13),
                child: stacked
                  ? Row(spacing: 12, children: [icon, Expanded(child: label), Icon(chevron, size: 17)])
                  : Column(mainAxisAlignment: MainAxisAlignment.center, spacing: 6, children: [icon, label]),
              ),
            ),
          ),
        );
      }
      Widget group(Iterable<String> types) => IntrinsicHeight(child: Row(
        spacing: 8, crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [for (final type in types) Expanded(child: tile(type))],
      ));
      return Column(spacing: 8, children: [
        if (stacked) ...eventNames.keys.map(tile) else ...[group(eventNames.keys.take(3)), group(eventNames.keys.skip(3))],
      ]);
    }),
  ]);
}

class DiaryPage extends StatefulWidget {
  const DiaryPage(this.purpose, {super.key});
  final String purpose;
  @override
  State<DiaryPage> createState() => _DiaryPageState();
}

class _DiaryPageState extends State<DiaryPage> {
  bool _reviewed = false, _submitted = false;

  Future<void> _submit(AppModel m, String id) async {
    final answer = await ask(context, message: Copy.submitConfirm, answers: const [('review', 'Kayıtları gözden geçir', AnswerKind.cancel), ('send', 'Gönder', AnswerKind.primary)]);
    if (answer != 'send' || !mounted) return;
    await m.run(Cmd.submitDiary(sessionId: id, coverageConfirmed: _reviewed));
    if (mounted) setState(() => _submitted = true);
  }

  @override
  Widget build(BuildContext context) {
    final m = Model.of(context), d = diaryOf(m, widget.purpose, open: true);
    final drafts = [for (final x in m.drafts) if (x.sessionId == d?['id']) x];
    return AppScaffold(title: diaryNames[widget.purpose]!,
      body: PageBody(children: [
        if (_submitted) ...[
          Notice(widget.purpose == 'BASELINE' ? Copy.submitted : '${Copy.submitted.split('. ').first}.', title: 'Günlüğünüz gönderildi'),
          FilledButton(onPressed: () => Navigator.pop(context), child: const Text('Ana sayfaya dön')),
        ] else if (d == null) const Notice('Açık bir günlük yok. Güncel durumunuz Ana Sayfa’da.') else ...[
          if (widget.purpose == 'DEMO') const Notice('Bu bir denemedir. Buradaki kayıtlar doktorunuza gönderilmez.', color: warn),
          Panel(children: [
            _Elapsed(d['elapsedMs']),
            Fact('Başlangıç', dateText(d['startedAt'])),
            if (d['targetReached'] == true) const Text(Copy.diaryTarget) else if (d['minimumReached'] == true) const Text(Copy.diaryMinimum),
          ]),
          _QuickEntries(d['id']),
          for (final x in drafts)
            Panel(title: eventNames[x.type], children: [
              Text('${dateText(x.detail['occurredAt'])} · Bu cihazda saklandı, henüz iletilmedi'),
              TextButton(onPressed: () => m.discardDraft(x.id), child: const Text('Cihazdaki kaydı sil')),
            ]),
          Panel(title: 'Kayıtlarınız', children: [
            if ((d['events'] as List).isEmpty) const Text('Henüz kayıt yok.'),
            for (final e in sortedEvents(d)) EventTile(e, sessionId: d['id'], editable: true),
          ]),
          SummaryFacts(d),
          if (widget.purpose != 'DEMO') ...[
            if (d['minimumReached'] == true) ...[
              CheckTile(label: 'Kayıtlarımı gözden geçirdim', value: _reviewed, onChanged: (x) => setState(() => _reviewed = x)),
              if (drafts.isNotEmpty) const Notice(Copy.submitFailed, title: 'Önce cihazdaki kayıtları iletin', color: warn),
              ActionButton('Günlüğü tamamla ve gönder', () => _submit(m, d['id']), enabled: _reviewed && drafts.isEmpty),
              if (d['targetReached'] != true) OutlinedButton(onPressed: () => Navigator.pop(context), child: const Text('72 saate devam et')),
            ],
            const ReminderPanel(kind: 'DIARY'),
          ],
        ],
      ]),
    );
  }
}

List<Map<String, dynamic>> sortedEvents(Map<String, dynamic> d) => [for (final e in d['events'] as List) Map<String, dynamic>.from(e)]..sort((a, b) => '${b['occurred_at'] ?? b['entered_at']}'.compareTo('${a['occurred_at'] ?? a['entered_at']}'));

class SummaryFacts extends StatelessWidget {
  const SummaryFacts(this.d, {super.key});
  final Map<String, dynamic> d;
  @override
  Widget build(BuildContext context) {
    final s = d['summary'] as Map;
    return Panel(title: 'Özet', children: [
      RecordBars(s),
      const Text(Copy.summaryBoundary, style: TextStyle(color: muted)),
    ]);
  }
}

String eventText(Map<String, dynamic> e) => [
      e['time_status'] == 'UNKNOWN' ? 'Zamanı bilinmiyor' : '${dateText(e['occurred_at'])}${e['time_status'] == 'APPROXIMATE' ? ' (yaklaşık)' : ''}',
      if (e['volume_status'] == 'MEASURED') '${e['volume_ml']} ml',
      if (e['volume_status'] == 'NOT_MEASURED') 'Ölçülmedi',
      if (e['volume_status'] == 'UNKNOWN') 'Miktar bilinmiyor',
      if (e['fluid_source'] != null) e['fluid_amount_ml'] == null ? 'Miktar bilinmiyor' : '${e['fluid_amount_ml']} ml',
      if (e['retrospective'] == true) 'Sonradan girildi',
    ].join(' · ');

class EventTile extends StatelessWidget {
  const EventTile(this.e, {super.key, required this.sessionId, this.editable = false});
  final Map<String, dynamic> e;
  final String sessionId;
  final bool editable;
  @override
  Widget build(BuildContext context) => ListTile(
        contentPadding: EdgeInsets.zero,
        leading: eventTints[e['type']] == null ? null : Pictogram(eventTints[e['type']]!),
        title: Text(eventNames[e['type']] ?? ''),
        subtitle: Text(eventText(e)),
        trailing: editable ? const Icon(Icons.edit_outlined, semanticLabel: 'Düzenle') : null,
        onTap: editable ? () => push(context, EventPage(sessionId: sessionId, type: e['type'], existing: e)) : null,
      );
}

/// One form for the five source actions; only the fields of the chosen type are shown or sent.
class EventPage extends StatefulWidget {
  const EventPage({super.key, required this.sessionId, required this.type, this.existing});
  final String sessionId;
  final String type;
  final Map<String, dynamic>? existing;
  @override
  State<EventPage> createState() => _EventPageState();
}

class _EventPageState extends State<EventPage> {
  late final Map<String, dynamic> _e = widget.existing ?? const {};
  late String? _when = widget.existing == null ? null : 'EARLIER';
  late DateTime? _at = _e['occurred_at'] == null ? null : DateTime.parse(_e['occurred_at']).toLocal();
  late bool _unknown = _e['time_status'] == 'UNKNOWN', _approx = _e['time_status'] == 'APPROXIMATE';
  late String? _volume = _e['volume_status'], _source = _e['fluid_source'], _urgency = _e['leak_urgency'], _linked = _e['linked_event_id'];
  late bool _leak = _e['leak_linked'] == true, _morning = _e['first_morning_void'] == true;
  late final _ml = TextEditingController(text: '${_e['volume_ml'] ?? _e['fluid_amount_ml'] ?? ''}'), _a = TextEditingController(text: _e['sensation'] ?? _e['fluid_type'] ?? _e['leak_amount'] ?? ''), _b = TextEditingController(text: _e['leak_context'] ?? _e['not_measured_reason'] ?? '');

  @override
  void dispose() {
    for (final c in [_ml, _a, _b]) {
      c.dispose();
    }
    super.dispose();
  }

  Future<void> _pick() async {
    final now = Model.read(context).now(), start = _at ?? now;
    final at = await pickDateTime(context, initial: start, first: now.subtract(const Duration(days: 30)), last: now);
    if (at != null && mounted) setState(() => _at = at);
  }

  int? get _amount => int.tryParse(_ml.text.trim());
  bool get _valid {
    if (_when == null || (_when == 'EARLIER' && !_unknown && _at == null)) return false;
    if (widget.type == 'VOID') return _volume != null && (_volume != 'MEASURED' || _amount != null);
    if (widget.type == 'FLUID') return _source != null && (_source == 'UNKNOWN' || _amount != null);
    return true;
  }

  Map<String, dynamic> _detail(DateTime now) {
    final earlier = _when == 'EARLIER', unknown = earlier && _unknown, at = earlier ? _at : now, isVoid = widget.type == 'VOID', isFluid = widget.type == 'FLUID', isLeak = widget.type == 'LEAK';
    return diaryDetail(
      occurredAt: unknown ? null : at!.toUtc().toIso8601String(),
      timeStatus: unknown ? 'UNKNOWN' : earlier && _approx ? 'APPROXIMATE' : 'EXACT',
      retrospective: widget.existing == null ? earlier : _e['retrospective'] == true,
      volumeStatus: isVoid ? _volume : null,
      volumeMl: isVoid && _volume == 'MEASURED' ? _amount : null,
      notMeasuredReason: isVoid && _volume == 'NOT_MEASURED' ? orNull(_b) : null,
      sensation: isVoid ? orNull(_a) : null,
      leakLinked: isVoid && _leak,
      firstMorningVoid: isVoid && _morning ? true : null,
      fluidSource: isFluid ? _source : null,
      fluidAmountMl: isFluid && _source != 'UNKNOWN' ? _amount : null,
      fluidType: isFluid ? orNull(_a) : null,
      leakUrgency: isLeak ? _urgency : null,
      leakAmount: isLeak ? orNull(_a) : null,
      leakContext: isLeak ? orNull(_b) : null,
      linkedEventId: isLeak ? _linked : null,
    );
  }

  Future<void> _save({bool removed = false}) async {
    final m = Model.read(context), nav = Navigator.of(context), messenger = ScaffoldMessenger.of(context);
    var received = true;
    if (widget.existing == null) {
      received = await m.addDiaryEvent(widget.sessionId, widget.type, _detail(m.now()));
    } else {
      await m.run(Cmd.reviseDiaryEvent(eventId: _e['id'], detail: _detail(m.now()), removed: removed));
    }
    nav.pop();
    messenger.showSnackBar(SnackBar(content: Text(received ? Copy.received : Copy.stored)));
  }

  @override
  Widget build(BuildContext context) {
    final voids = [for (final d in (Model.of(context).view['diaries'] as List?) ?? const []) if (d['id'] == widget.sessionId) ...sortedEvents(Map<String, dynamic>.from(d)).where((e) => e['type'] == 'VOID')];
    return AppScaffold(title: eventNames[widget.type]!,
      body: PageBody(children: [
        Panel(title: 'Zaman', children: [
          if (widget.existing == null) Choices<String>(label: '', options: const {'NOW': 'Şimdi oldu', 'EARLIER': 'Daha önce oldu'}, value: _when, onChanged: (x) => setState(() => _when = x)),
          if (_when == 'EARLIER') ...[
            if (!_unknown) OutlinedButton(onPressed: _pick, child: Text(_at == null ? 'Tarih ve saat seç' : dateText(_at!.toIso8601String()))),
            if (!_unknown) CheckTile(label: 'Yaklaşık zaman', value: _approx, onChanged: (x) => setState(() => _approx = x)),
            CheckTile(label: 'Zamanını hatırlamıyorum', value: _unknown, onChanged: (x) => setState(() => _unknown = x)),
          ],
        ]),
        if (widget.type == 'VOID')
          Panel(title: 'İdrar miktarı', children: [
            Choices<String>(label: '', options: const {'MEASURED': 'Ölçtüm', 'NOT_MEASURED': 'Ölçmedim', 'UNKNOWN': 'Bilmiyorum'}, value: _volume, onChanged: (x) => setState(() => _volume = x)),
            if (_volume == 'MEASURED') Field('Miktar (ml)', _ml, number: true, onChanged: () => setState(() {})),
            if (_volume == 'NOT_MEASURED') Field('Ölçülmeme nedeni (isteğe bağlı)', _b),
            Field('Sıkışma hissi (isteğe bağlı)', _a),
            CheckTile(label: 'Bu sırada idrar kaçırdım', value: _leak, onChanged: (x) => setState(() => _leak = x)),
            CheckTile(label: 'Sabah ilk işeme', value: _morning, onChanged: (x) => setState(() => _morning = x)),
          ]),
        if (widget.type == 'FLUID')
          Panel(title: 'Sıvı miktarı', children: [
            Choices<String>(label: 'Miktarı nereden biliyorsunuz?', options: const {'MEASURED': 'Ölçtüm', 'CONTAINER': 'Bardak veya kaptan', 'PACKAGING': 'Ambalajdan', 'APPROXIMATE': 'Yaklaşık', 'UNKNOWN': 'Bilmiyorum'}, value: _source, onChanged: (x) => setState(() => _source = x)),
            if (_source != null && _source != 'UNKNOWN') Field('Miktar (ml)', _ml, number: true, onChanged: () => setState(() {})),
            Field('Sıvı türü (isteğe bağlı)', _a),
          ]),
        if (widget.type == 'LEAK')
          Panel(title: 'Ayrıntılar (isteğe bağlı)', children: [
            Choices<String>(label: 'Öncesinde ani sıkışma oldu mu?', options: const {'YES': 'Evet', 'NO': 'Hayır', 'DONT_REMEMBER': 'Hatırlamıyorum'}, value: _urgency, onChanged: (x) => setState(() => _urgency = x)),
            Field('Miktar', _a),
            Field('Ne yapıyordunuz?', _b),
            if (voids.isNotEmpty) Choices<String>(label: 'Bağlı işeme kaydı', options: {for (final e in voids.take(5)) '${e['id']}': eventText(e)}, value: _linked, onChanged: (x) => setState(() => _linked = x)),
          ]),
        ActionButton('Kaydet', _save, enabled: _valid),
        if (widget.existing != null) ActionButton('Kaydı kaldır', () => _save(removed: true), primary: false),
        TextButton(onPressed: () => Navigator.pop(context), child: const Text('İptal')),
      ]),
    );
  }
}

class ReminderPanel extends StatelessWidget {
  const ReminderPanel({super.key, required this.kind});
  final String kind;
  @override
  Widget build(BuildContext context) {
    final m = Model.of(context), r = [for (final x in m.view['reminders'] as List) if (x['kind'] == kind) x].firstOrNull, on = r?['enabled'] == true;
    Future<void> set(bool enabled, [String? time]) => m.run(Cmd.setReminder(kind: kind, enabled: enabled, localTime: time, devicePermission: 'UNKNOWN'));
    return Panel(title: 'Hatırlatma', children: [
      if (kind == 'DIARY') const Text(Copy.reminder),
      Fact('Durum', on ? 'Açık · ${'${r['local_time']}'.substring(0, 5)}' : 'Kapalı'),
      const Text('Bu sürümde cihaz bildirimi bağlı değil; yalnız tercihiniz kaydedilir.', style: TextStyle(color: muted)),
      ActionButton(on ? 'Saati değiştir' : 'Evet, saat seç', primary: false, () async {
        final t = await pickTime(context, const TimeOfDay(hour: 20, minute: 0));
        if (t != null) await set(true, '${two(t.hour)}:${two(t.minute)}');
      }),
      ActionButton(on ? 'Hatırlatmayı kapat' : 'Hayır, istemiyorum', () => set(false), primary: false),
    ]);
  }
}
