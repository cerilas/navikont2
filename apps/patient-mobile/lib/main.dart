import 'package:material_ui/material_ui.dart';
import 'data/api.dart';
import 'data/app_model.dart';
import 'data/vault.dart';
import 'ui/common.dart';
import 'ui/shell.dart';

/// Set per build with --dart-define. Release builds refuse a missing or non-HTTPS address.
const apiUrl = String.fromEnvironment('API_URL');
const isRelease = bool.fromEnvironment('dart.vm.product');

void main() {
  WidgetsFlutterBinding.ensureInitialized();
  if (apiUrl.isEmpty || (isRelease && !apiUrl.startsWith('https://'))) {
    runApp(const MaterialApp(home: Scaffold(body: Center(child: Text('Sunucu adresi yapılandırılmamış.')))));
    return;
  }
  runApp(NavikontApp(AppModel(Api(apiUrl), SecureVault())..start()));
}

class NavikontApp extends StatefulWidget {
  const NavikontApp(this.model, {super.key});
  final AppModel model;
  @override
  State<NavikontApp> createState() => _NavikontAppState();
}

class _NavikontAppState extends State<NavikontApp> with WidgetsBindingObserver {
  final _navigator = GlobalKey<NavigatorState>();

  // an ended session must not leave an open page covering the sign-in screen
  void _onModel() {
    if (widget.model.phase == Phase.ready) return;
    closeAlert();
    _navigator.currentState?.popUntil((r) => r.isFirst);
  }

  @override
  void initState() {
    super.initState();
    widget.model.addListener(_onModel);
    WidgetsBinding.instance.addObserver(this);
  }

  @override
  void dispose() {
    widget.model.removeListener(_onModel);
    WidgetsBinding.instance.removeObserver(this);
    super.dispose();
  }

  // a plan, hold or closure may have changed while the app was in the background
  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    if (state == AppLifecycleState.resumed && widget.model.phase == Phase.ready) widget.model.refresh();
  }

  @override
  Widget build(BuildContext context) => Model(
        model: widget.model,
        child: MaterialApp(
          navigatorKey: _navigator,
          title: 'Navikont',
          debugShowCheckedModeBanner: false,
          theme: theme(),
          locale: const Locale('tr'),
          supportedLocales: const [Locale('tr')],
          localizationsDelegates: GlobalMaterialLocalizations.delegates,
          home: const Root(),
        ),
      );
}
