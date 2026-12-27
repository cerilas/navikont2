import 'package:material_ui/material_ui.dart';
import '../copy.dart';
import '../data/api.dart';
import '../data/app_model.dart';
import 'platform.dart';
import 'visuals.dart';
export 'platform.dart';
export 'visuals.dart';

class Model extends InheritedNotifier<AppModel> {
  const Model({super.key, required AppModel model, required super.child}) : super(notifier: model);
  static AppModel of(BuildContext c) => c.dependOnInheritedWidgetOfExactType<Model>()!.notifier!;
  static AppModel read(BuildContext c) => c.getInheritedWidgetOfExactType<Model>()!.notifier!;
}

/// Technical wording only. A refusal never suggests a clinical action.
String errorText(Object e) => switch (e) {
      OfflineException() => 'Sunucuya ulaşılamadı. İşleminiz tamamlanmadı; yeniden deneyin.',
      ApiException(code: 'LOGIN_FAILED') => 'Kullanıcı adı veya şifre hatalı.',
      ApiException(code: 'INVITE_NOT_VALID') => 'Bu kart geçersiz, süresi dolmuş veya daha önce kullanılmış. Şifrenizi belirlediyseniz giriş yapın; belirlemediyseniz klinikten yeni kart isteyin.',
      ApiException(code: 'OTP_WRONG') => 'Doğrulama kodu hatalı. Kontrol edip yeniden yazın.',
      ApiException(code: 'OTP_EXPIRED') => 'Doğrulama kodunun süresi doldu veya deneme hakkı bitti. Yeni kod isteyin.',
      ApiException(code: 'OTP_TOO_SOON') => 'Yeni kod istemek için bir dakika bekleyin.',
      ApiException(code: 'OTP_LIMIT_REACHED') => 'Bu kartla daha fazla kod gönderilemez. Klinikten yeni kart isteyin.',
      ApiException(code: 'OTP_NOT_SENT') => 'Kod gönderilemedi. Yeniden deneyin veya diğer gönderim yolunu seçin.',
      ApiException(code: 'PASSWORD_NOT_VALID') => 'Bu şifre kullanılamaz. En az 8 karakter olmalı ve kullanıcı adınızla aynı olmamalı.',
      ApiException(code: 'TOO_MANY_ATTEMPTS') => 'Çok fazla deneme yapıldı. Bir süre sonra yeniden deneyin.',
      ApiException(code: 'IDENTITY_PROVIDER_NOT_CONFIGURED') => 'Giriş hizmeti bu ortamda yapılandırılmamış.',
      ApiException(code: 'DIARY_NOT_SUBMITTABLE', :final details) => _diaryReasons(details),
      ApiException(code: 'CONTENT_NOT_PUBLISHED' || 'CONTENT_HAS_UNRESOLVED_TOKEN') => 'Bu içerik henüz yayımlanmadı.',
      ApiException(code: 'INVALID_DIARY_EVENT', :final details) when '$details'.contains('OCCURRED_BEFORE_SESSION') => 'Kayıt zamanı günlüğün başlangıcından önce olamaz.',
      ApiException(code: 'INVALID_DIARY_EVENT', :final details) when '$details'.contains('OCCURRED_IN_FUTURE') => 'Kayıt zamanı gelecekte olamaz.',
      ApiException(status: 422) => 'Bilgileri kontrol edip yeniden deneyin.',
      ApiException(status: 401) => 'Oturumunuz sona erdi. Yeniden giriş yapın.',
      ApiException() => 'Bu işlem şu anda yapılamıyor. Ekran güncel durumunuza göre yenilendi.',
      _ => 'Beklenmeyen bir sorun oluştu. Yeniden deneyin.',
    };
String _diaryReasons(Object? d) => [
      if ('$d'.contains('MINIMUM_24H')) 'En az 24 saatlik kayıt süresi henüz dolmadı.',
      if ('$d'.contains('NO_EVENTS')) 'Günlükte kayıt yok.',
      if ('$d'.contains('SINGLE_EVENT')) 'Günlükte yalnız bir kayıt var.',
      if ('$d'.contains('COVERAGE')) 'Kayıtlarınızı gözden geçirdiğinizi belirtin.',
    ].join(' ');

void push(BuildContext c, Widget page) => Navigator.of(c).push(MaterialPageRoute<void>(builder: (_) => page));

class PageBody extends StatelessWidget {
  const PageBody({super.key, required this.children});
  final List<Widget> children;
  @override
  Widget build(BuildContext context) => SingleChildScrollView(
        // the padding includes the bars, so the first and last item can always be scrolled clear of them
        padding: MediaQuery.paddingOf(context) + const EdgeInsets.fromLTRB(16, 12, 16, 28),
        child: Center(
          child: ConstrainedBox(
            constraints: const BoxConstraints(maxWidth: 650),
            child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [for (final c in children) Padding(padding: const EdgeInsets.only(bottom: 14), child: c)]),
          ),
        ),
      );
}

class Panel extends StatelessWidget {
  const Panel({super.key, this.title, this.cover, this.next = false, required this.children});
  final String? title;
  final Scene? cover;

  /// The one thing to do now. Android gives it the primary container colour.
  final bool next;
  final List<Widget> children;
  @override
  Widget build(BuildContext context) => Material(
        color: next && !isIos ? Theme.of(context).colorScheme.primaryContainer : Colors.white,
        clipBehavior: Clip.antiAlias,
        borderRadius: BorderRadius.circular(isIos ? 26 : 28),
        child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
          if (cover != null) SceneCover(cover!),
          Padding(
            padding: const EdgeInsets.all(20),
            child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, spacing: 12, children: [
              if (title != null) Semantics(header: true, child: Text(title!, style: Theme.of(context).textTheme.titleMedium)),
              ...children,
            ]),
          ),
        ]),
      );
}

class Notice extends StatelessWidget {
  const Notice(this.text, {super.key, this.color = accent, this.title});
  final String text;
  final String? title;
  final Color color;
  @override
  Widget build(BuildContext context) => Semantics(
        liveRegion: true,
        child: Container(
          padding: const EdgeInsets.all(14),
          decoration: BoxDecoration(color: Color.alphaBlend(color.withValues(alpha: .09), Colors.white), borderRadius: BorderRadius.circular(isIos ? 18 : 20)),
          child: Row(crossAxisAlignment: CrossAxisAlignment.start, spacing: 12, children: [
            Icon(color == stop ? Icons.error_outline_rounded : color == warn ? Icons.warning_amber_rounded : Icons.info_outline_rounded, color: color, size: 24),
            Expanded(child: Column(crossAxisAlignment: CrossAxisAlignment.start, spacing: 4, children: [if (title != null) Text(title!, style: const TextStyle(fontWeight: FontWeight.w700)), Text(text)])),
          ]),
        ),
      );
}

/// Shown at the top of every tab.
List<Widget> statusNotices(AppModel m) => [
      if (m.stale) const Notice('Bağlantı yok. Son alınan bilgiler gösteriliyor ve güncel olmayabilir.', color: warn),
      if (m.drafts.isNotEmpty) DraftNotice(m),
    ];

class DraftNotice extends StatelessWidget {
  const DraftNotice(this.m, {super.key});
  final AppModel m;
  @override
  Widget build(BuildContext context) => Column(crossAxisAlignment: CrossAxisAlignment.stretch, spacing: 8, children: [
        const Notice(Copy.stored, title: 'Kaydınız henüz iletilmedi', color: warn),
        ActionButton('Yeniden dene', () async {
          final refused = await m.sendDrafts();
          if (refused > 0 && context.mounted) ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text('$refused kayıt kabul edilmedi. Günlük ekranında inceleyebilirsiniz.')));
        }, primary: false),
      ]);
}

class Fact extends StatelessWidget {
  const Fact(this.label, this.value, {super.key});
  final String label;
  final String value;
  @override
  Widget build(BuildContext context) => MergeSemantics(child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [Text(label, style: Theme.of(context).textTheme.bodySmall?.copyWith(color: muted)), Text(value, style: const TextStyle(fontWeight: FontWeight.w600))]));
}

/// Runs one action at a time and shows its real outcome next to the button.
class ActionButton extends StatefulWidget {
  const ActionButton(this.label, this.action, {super.key, this.primary = true, this.enabled = true});
  final String label;
  final Future<void> Function() action;
  final bool primary;
  final bool enabled;
  @override
  State<ActionButton> createState() => _ActionButtonState();
}

class _ActionButtonState extends State<ActionButton> {
  bool _busy = false;
  String? _error;
  Future<void> _run() async {
    setState(() {
      _busy = true;
      _error = null;
    });
    String? error;
    try {
      await widget.action();
    } on Object catch (e) {
      error = errorText(e);
    }
    if (mounted) {
      setState(() {
        _busy = false;
        _error = error;
      });
    }
  }

  @override
  Widget build(BuildContext context) {
    final onTap = widget.enabled && !_busy ? _run : null;
    final child = Text(_busy ? 'Bekleyin…' : widget.label, textAlign: TextAlign.center);
    return Column(crossAxisAlignment: CrossAxisAlignment.stretch, spacing: 8, children: [
      widget.primary ? FilledButton(onPressed: onTap, child: child) : OutlinedButton(onPressed: onTap, child: child),
      if (_error != null) Notice(_error!, color: stop),
    ]);
  }
}

/// Never preselects an answer.
class Choices<T> extends StatelessWidget {
  const Choices({super.key, required this.label, required this.options, required this.value, required this.onChanged});
  final String label;
  final Map<T, String> options;
  final T? value;
  final ValueChanged<T?> onChanged;
  @override
  Widget build(BuildContext context) => Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
        if (label.isNotEmpty) Padding(padding: EdgeInsets.only(bottom: isIos ? 2 : 8), child: Text(label, style: const TextStyle(fontWeight: FontWeight.w600))),
        RadioGroup<T>(
          groupValue: value,
          onChanged: onChanged,
          child: Column(children: [for (final (i, o) in options.entries.indexed) ChoiceTile<T>(value: o.key, label: o.value, selected: o.key == value, onTap: () => onChanged(o.key), first: i == 0, last: i == options.length - 1)]),
        ),
      ]);
}

class Field extends StatelessWidget {
  const Field(this.label, this.controller, {super.key, this.lines = 1, this.number = false, this.credential = false, this.secret = false, this.autofill, this.onChanged});
  final String label;
  final TextEditingController controller;
  final int lines;
  final bool number, credential, secret;
  final String? autofill;
  final VoidCallback? onChanged;
  @override
  Widget build(BuildContext context) {
    final field = TextField(controller: controller, obscureText: secret, autocorrect: !credential, enableSuggestions: !credential, autofillHints: autofill == null ? null : [autofill!], minLines: lines, maxLines: lines == 1 ? 1 : lines + 4, keyboardType: number ? TextInputType.number : null, onChanged: (_) => onChanged?.call(), decoration: isIos ? const InputDecoration() : InputDecoration(labelText: label, alignLabelWithHint: true));
    if (!isIos) return field;
    return Column(crossAxisAlignment: CrossAxisAlignment.stretch, spacing: 6, children: [ExcludeSemantics(child: Text(label, style: Theme.of(context).textTheme.bodySmall?.copyWith(color: muted))), MergeSemantics(child: Semantics(label: label, child: field))]);
  }
}

String? orNull(TextEditingController c) => c.text.trim().isEmpty ? null : c.text.trim();
