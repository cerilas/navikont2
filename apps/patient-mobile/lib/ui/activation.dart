import 'package:material_ui/material_ui.dart';
import 'package:mobile_scanner/mobile_scanner.dart';
import 'common.dart';

const _prefix = 'NAVIKONT:';

/// Clinic card, then the code sent to the phone recorded at the clinic, then the patient's own password.
class ActivationPage extends StatefulWidget {
  const ActivationPage({super.key});
  @override
  State<ActivationPage> createState() => _ActivationPageState();
}

class _ActivationPageState extends State<ActivationPage> {
  final _card = TextEditingController(), _otp = TextEditingController(), _password = TextEditingController(), _again = TextEditingController();
  Map<String, dynamic>? _sent;

  @override
  void dispose() {
    for (final c in [_card, _otp, _password, _again]) {
      c.dispose();
    }
    super.dispose();
  }

  Future<void> _scan() async {
    final code = await Navigator.of(context).push(MaterialPageRoute<String>(builder: (_) => const ScanPage()));
    if (code != null && mounted) setState(() => _card.text = code);
  }

  Future<void> _send(String channel) async {
    final r = await Model.read(context).api.inviteChallenge(_card.text.trim(), channel);
    if (!mounted) return;
    setState(() {
      _sent = r;
      _otp.clear();
    });
  }

  Future<void> _complete() async {
    final navigator = Navigator.of(context);
    await Model.read(context).activate(code: _card.text.trim(), challengeId: _sent!['challengeId'], otp: _otp.text.trim(), password: _password.text);
    if (mounted) navigator.popUntil((r) => r.isFirst);
  }

  void _changed() => setState(() {});

  @override
  Widget build(BuildContext context) {
    final sent = _sent;
    return AppScaffold(title: 'Giriş kartı', body: PageBody(key: ValueKey(sent == null), children: sent == null ? _cardStep() : _passwordStep(sent)));
  }

  List<Widget> _cardStep() {
    final ready = _card.text.replaceAll(RegExp(r'[\s-]'), '').length == 10;
    return [
      Panel(title: 'Klinikte verilen kart', children: [
        const _CardGuide(),
        OutlinedButton.icon(onPressed: _scan, icon: const Icon(Icons.qr_code_scanner_rounded), label: const Text('Karekodu okut')),
        Field('Kart kodu', _card, credential: true, onChanged: _changed),
        const Text('Doğrulama kodu, klinikte kayıtlı cep telefonunuza gönderilir.'),
        ActionButton('Kodu WhatsApp ile gönder', () => _send('WHATSAPP'), enabled: ready),
        ActionButton('Kodu SMS ile gönder', () => _send('SMS'), enabled: ready, primary: false),
      ]),
    ];
  }

  List<Widget> _passwordStep(Map<String, dynamic> sent) {
    final long = _password.text.length >= 8, match = _password.text == _again.text;
    return [
      Notice('Kod, ${sent['phone']} ile biten numaranıza ${sent['channel'] == 'SMS' ? 'SMS' : 'WhatsApp'} ile gönderildi. 5 dakika geçerlidir.'),
      Panel(title: 'Şifrenizi belirleyin', children: [
        Fact('Kullanıcı adınız', '${sent['subject']}'),
        const Text('Sonraki girişlerinizde bu kullanıcı adını ve şifrenizi kullanırsınız.'),
        Field('Doğrulama kodu', _otp, number: true, credential: true, autofill: AutofillHints.oneTimeCode, onChanged: _changed),
        Field('Yeni şifre (en az 8 karakter)', _password, credential: true, secret: true, autofill: AutofillHints.newPassword, onChanged: _changed),
        Field('Yeni şifre, tekrar', _again, credential: true, secret: true, autofill: AutofillHints.newPassword, onChanged: _changed),
        if (_again.text.isNotEmpty && !match) const Notice('İki şifre aynı değil.', color: warn),
        ActionButton('Şifremi kaydet ve giriş yap', _complete, enabled: long && match && _otp.text.trim().length == 6),
      ]),
      Panel(title: 'Kod gelmedi mi?', children: [
        ActionButton('WhatsApp ile yeniden gönder', () => _send('WHATSAPP'), primary: false),
        ActionButton('SMS ile gönder', () => _send('SMS'), primary: false),
      ]),
    ];
  }
}

/// A single walkthrough of the sign-in steps, not an indication that any step succeeded.
class _CardGuide extends StatelessWidget {
  const _CardGuide();

  @override
  Widget build(BuildContext context) {
    final still = MediaQuery.disableAnimationsOf(context);
    return Semantics(
      label: 'Kart kodu, ardından telefon doğrulaması ve şifre.',
      excludeSemantics: true,
      child: Container(
        padding: const EdgeInsets.symmetric(vertical: 18, horizontal: 12),
        decoration: BoxDecoration(color: const Color(0xffeaf5f2), borderRadius: BorderRadius.circular(20)),
        child: TweenAnimationBuilder<double>(
          duration: still ? Duration.zero : const Duration(milliseconds: 1700),
          tween: Tween(begin: still ? 1.0 : 0.0, end: 1),
          builder: (_, value, _) {
            Widget step(IconData icon, int index) {
              final progress = (value * 3 - index).clamp(0.0, 1.0);
              return Transform.translate(
                offset: Offset(0, 7 * (1 - Curves.easeOut.transform(progress))),
                child: Opacity(
                  opacity: .4 + .6 * progress,
                  child: Icon(icon, color: accent, size: 38),
                ),
              );
            }

            return FittedBox(
              fit: BoxFit.scaleDown,
              child: Row(mainAxisSize: MainAxisSize.min, spacing: 16, children: [
                step(Icons.qr_code_2_rounded, 0),
                const Icon(Icons.arrow_forward_rounded, size: 18, color: muted),
                step(Icons.sms_outlined, 1),
                const Icon(Icons.arrow_forward_rounded, size: 18, color: muted),
                step(Icons.lock_outline_rounded, 2),
              ]),
            );
          },
        ),
      ),
    );
  }
}

/// Reads only a Navikont card. Any other code is ignored and nothing is opened.
class ScanPage extends StatefulWidget {
  const ScanPage({super.key});
  @override
  State<ScanPage> createState() => _ScanPageState();
}

class _ScanPageState extends State<ScanPage> {
  final _camera = MobileScannerController(formats: const [BarcodeFormat.qrCode]);
  bool _done = false;

  @override
  void dispose() {
    _camera.dispose();
    super.dispose();
  }

  void _found(BarcodeCapture c) {
    final value = c.barcodes.map((b) => b.rawValue ?? '').where((v) => v.startsWith(_prefix)).firstOrNull;
    if (value == null || _done || !mounted) return;
    _done = true;
    Navigator.of(context).pop(value.substring(_prefix.length));
  }

  @override
  Widget build(BuildContext context) => AppScaffold(
        title: 'Karekodu okut',
        body: PageBody(children: [
          const Text('Kartınızdaki karekodu çerçevenin içinde tutun.'),
          ClipRRect(
            borderRadius: BorderRadius.circular(24),
            child: AspectRatio(
              aspectRatio: 1,
              child: MobileScanner(
                controller: _camera,
                onDetect: _found,
                errorBuilder: (_, _) => const ColoredBox(color: Colors.white, child: Center(child: Padding(padding: EdgeInsets.all(24), child: Text('Kamera kullanılamıyor. Geri dönüp kart kodunu yazabilirsiniz.', textAlign: TextAlign.center)))),
              ),
            ),
          ),
        ]),
      );
}
