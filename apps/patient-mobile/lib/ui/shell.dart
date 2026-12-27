import 'package:material_ui/material_ui.dart';
import '../data/app_model.dart';
import 'activation.dart';
import 'common.dart';
import 'help.dart';
import 'home.dart';
import 'plan.dart';
import 'records.dart';

class Root extends StatelessWidget {
  const Root({super.key});
  @override
  Widget build(BuildContext context) {
    final m = Model.of(context);
    return switch (m.phase) {
      Phase.starting => const Scaffold(body: Loader()),
      Phase.signedOut => const LoginPage(),
      Phase.noEpisode => _Message('Programınız henüz başlatılmadı', 'Hesabınıza bağlı bir program kaydı yok. Kaydı doktorunuz başlatır.', m),
      Phase.unavailable => _Message('Güncel durumunuz alınamadı', 'Sunucuya ulaşılamadığı için planınız ve görevleriniz gösterilmiyor.', m),
      Phase.ready => const Shell(),
    };
  }
}

class _Message extends StatelessWidget {
  const _Message(this.title, this.text, this.m);
  final String title;
  final String text;
  final AppModel m;
  @override
  Widget build(BuildContext context) => AppScaffold(title: 'Navikont', branded: true,
        body: PageBody(children: [
          Panel(title: title, cover: m.phase == Phase.noEpisode ? Scene.morning : null, children: [Text(text), ActionButton('Yeniden dene', m.refresh), OutlinedButton(onPressed: () => push(context, const SafetyInfoPage()), child: const Text('Yardım')), TextButton(onPressed: m.logout, child: const Text('Çıkış'))]),
        ]),
      );
}

class LoginPage extends StatefulWidget {
  const LoginPage({super.key});
  @override
  State<LoginPage> createState() => _LoginPageState();
}

class _LoginPageState extends State<LoginPage> {
  final _user = TextEditingController(), _code = TextEditingController();
  @override
  void dispose() {
    _user.dispose();
    _code.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) => AppScaffold(title: 'Navikont', branded: true,
        body: PageBody(children: [
          Panel(title: 'Giriş', cover: Scene.coast, children: [
            Field('Kullanıcı adı', _user, credential: true, autofill: AutofillHints.username),
            Field('Şifre', _code, credential: true, secret: true, autofill: AutofillHints.password),
            ActionButton('Giriş yap', () => Model.read(context).login(_user.text.trim(), _code.text)),
            OutlinedButton.icon(onPressed: () => push(context, const ActivationPage()), icon: const Icon(Icons.qr_code_rounded), label: const Text('Giriş kartım var')),
          ]),
          Padding(
            padding: const EdgeInsets.symmetric(horizontal: 16),
            child: Text('Klinikte verilen kartla şifrenizi belirleyin. Şifrenizi unuttuysanız klinikten yeni kart isteyin.', textAlign: TextAlign.center, style: Theme.of(context).textTheme.bodySmall?.copyWith(color: muted)),
          ),
          TextButton(onPressed: () => push(context, const SafetyInfoPage()), child: const Text('Yardım')),
        ]),
      );
}

class Shell extends StatefulWidget {
  const Shell({super.key});
  @override
  State<Shell> createState() => _ShellState();
}

class _ShellState extends State<Shell> {
  int _tab = 0;
  static const List<BarItem> _tabs = [
    (label: 'Ana Sayfa', symbol: 'house', icon: Icons.home_outlined, selectedIcon: Icons.home_rounded),
    (label: 'Planım', symbol: 'doc.text', icon: Icons.assignment_outlined, selectedIcon: Icons.assignment),
    (label: 'Kayıtlarım', symbol: 'list.bullet', icon: Icons.list_alt_outlined, selectedIcon: Icons.list_alt),
    (label: 'Yardım', symbol: 'questionmark.circle', icon: Icons.help_outline, selectedIcon: Icons.help),
  ];

  Future<void> _logout(AppModel m) async {
    if (m.drafts.isEmpty) return m.logout();
    final choice = await ask(context, title: 'İletilmemiş kayıtlarınız var', message: '${m.drafts.length} kayıt yalnız bu cihazda duruyor. Çıkmadan önce gönderebilir, cihazda bırakabilir veya silebilirsiniz.', answers: const [
      ('keep', 'Cihazda bırak ve çık', AnswerKind.normal),
      ('delete', 'Sil ve çık', AnswerKind.destructive),
      ('cancel', 'Vazgeç', AnswerKind.cancel),
    ]);
    if (choice == 'keep' || choice == 'delete') await m.logout(discardDrafts: choice == 'delete');
  }

  @override
  Widget build(BuildContext context) {
    final m = Model.of(context);
    return AppScaffold(
      title: _tabs[_tab].label,
      branded: _tab == 0,
      actions: [
        (label: 'Yenile', symbol: 'arrow.clockwise', icon: Icons.refresh_rounded, onTap: m.refresh),
        (label: 'Çıkış', symbol: 'rectangle.portrait.and.arrow.right', icon: Icons.logout_rounded, onTap: () => _logout(m)),
      ],
      tabs: _tabs,
      selected: _tab,
      onTab: (i) => setState(() => _tab = i),
      body: switch (_tab) { 0 => HomeTab(openHelp: () => setState(() => _tab = 3)), 1 => const PlanTab(), 2 => const RecordsTab(), _ => const HelpTab() },
    );
  }
}
