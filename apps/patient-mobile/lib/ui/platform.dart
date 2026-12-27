// Where the two platforms differ: iOS uses system bars, alerts and wheels (Liquid Glass is drawn by UIKit),
// Android uses Material 3 Expressive components.
import 'package:cupertino_ui/cupertino_ui.dart' show CupertinoActivityIndicator, CupertinoButton, CupertinoDatePicker, CupertinoDatePickerMode, CupertinoIcons, showCupertinoModalPopup;
import 'package:flutter/foundation.dart';
import 'package:flutter/gestures.dart';
import 'package:flutter/services.dart';
import 'package:material_ui/material_ui.dart';

bool get isIos => defaultTargetPlatform == TargetPlatform.iOS;

const accent = Color(0xFF0B5E63), ink = Color(0xFF17252B), muted = Color(0xFF55676F), stop = Color(0xFFA3261B), warn = Color(0xFF855000);
Color get ground => isIos ? const Color(0xFFF2F2F7) : _scheme.surfaceContainer;
final _scheme = ColorScheme.fromSeed(seedColor: accent, primary: accent, error: stop, onSurface: ink, primaryContainer: const Color(0xFFBFE6E8), onPrimaryContainer: ink);

ThemeData theme() => isIos ? _ios() : _android();

ThemeData _android() {
  final base = Typography.material2025(platform: TargetPlatform.android, colorScheme: _scheme).black;
  const expressive = StyleVariant.material3Expressive;
  const size = Size(64, 56);
  final label = base.labelLarge?.copyWith(fontSize: 17, height: 1.3, letterSpacing: .1, fontWeight: FontWeight.w600);
  return ThemeData(
    colorScheme: _scheme,
    scaffoldBackgroundColor: ground,
    typography: Typography.material2025(platform: TargetPlatform.android, colorScheme: _scheme),
    textTheme: base.copyWith(bodyMedium: const TextStyle(fontSize: 16, height: 1.5, letterSpacing: .15), bodySmall: const TextStyle(fontSize: 14, height: 1.4, letterSpacing: .2), titleMedium: const TextStyle(fontSize: 20, height: 1.3, letterSpacing: 0, fontWeight: FontWeight.w700), titleLarge: const TextStyle(fontSize: 28, height: 1.25, letterSpacing: 0, fontWeight: FontWeight.w700)),
    appBarTheme: AppBarTheme(backgroundColor: ground, foregroundColor: ink, elevation: 0, scrolledUnderElevation: 0, titleTextStyle: base.titleLarge?.copyWith(fontSize: 22, height: 1.2, fontWeight: FontWeight.w600, color: ink)),
    inputDecorationTheme: InputDecorationTheme(border: OutlineInputBorder(borderRadius: BorderRadius.circular(16)), filled: true, fillColor: Colors.white),
    filledButtonTheme: FilledButtonThemeData(variant: expressive, style: FilledButton.styleFrom(minimumSize: size, sizeVariant: ButtonSizeVariant.medium, textStyle: label)),
    // secondary buttons are tonal
    outlinedButtonTheme: OutlinedButtonThemeData(variant: expressive, style: OutlinedButton.styleFrom(minimumSize: size, sizeVariant: ButtonSizeVariant.medium, textStyle: label, side: BorderSide.none, backgroundColor: _scheme.secondaryContainer, foregroundColor: _scheme.onSecondaryContainer)),
    textButtonTheme: TextButtonThemeData(variant: expressive, style: TextButton.styleFrom(minimumSize: const Size(48, 48))),
    iconButtonTheme: const IconButtonThemeData(variant: expressive),
    navigationBarTheme: NavigationBarThemeData(height: 72, backgroundColor: _scheme.surfaceContainerHigh, indicatorColor: _scheme.primaryContainer),
    snackBarTheme: SnackBarThemeData(behavior: SnackBarBehavior.floating, shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(16))),
    dialogTheme: DialogThemeData(shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(28))),
  );
}

ThemeData _ios() {
  const label = TextStyle(fontSize: 17, fontWeight: FontWeight.w600, letterSpacing: -.4), size = Size(64, 50);
  OutlineInputBorder edge(Color c, double w) => OutlineInputBorder(borderRadius: BorderRadius.circular(14), borderSide: BorderSide(color: c, width: w));
  return ThemeData(
    platform: TargetPlatform.iOS,
    colorScheme: _scheme.copyWith(surface: Colors.white),
    scaffoldBackgroundColor: ground,
    splashFactory: NoSplash.splashFactory,
    textTheme: const TextTheme(bodyLarge: TextStyle(fontSize: 17, height: 1.35, letterSpacing: -.4), bodyMedium: TextStyle(fontSize: 17, height: 1.35, letterSpacing: -.4), bodySmall: TextStyle(fontSize: 15, height: 1.3, letterSpacing: -.2), titleMedium: TextStyle(fontSize: 20, height: 1.25, letterSpacing: -.45, fontWeight: FontWeight.w700), titleLarge: TextStyle(fontSize: 28, height: 1.2, letterSpacing: .3, fontWeight: FontWeight.w700)),
    inputDecorationTheme: InputDecorationTheme(filled: true, fillColor: Colors.white, contentPadding: const EdgeInsets.symmetric(horizontal: 16, vertical: 14), enabledBorder: edge(const Color(0xFF8A8A8E), .8), focusedBorder: edge(accent, 1.5)),
    filledButtonTheme: FilledButtonThemeData(style: FilledButton.styleFrom(minimumSize: size, shape: const StadiumBorder(), textStyle: label)),
    // secondary buttons are tinted, not outlined
    outlinedButtonTheme: OutlinedButtonThemeData(style: OutlinedButton.styleFrom(minimumSize: size, shape: const StadiumBorder(), side: BorderSide.none, backgroundColor: accent.withValues(alpha: .1), foregroundColor: accent, textStyle: label)),
    textButtonTheme: TextButtonThemeData(style: TextButton.styleFrom(minimumSize: const Size(48, 48), textStyle: label.copyWith(fontWeight: FontWeight.w400))),
    listTileTheme: const ListTileThemeData(titleTextStyle: TextStyle(fontSize: 17, letterSpacing: -.4, color: ink), subtitleTextStyle: TextStyle(fontSize: 15, letterSpacing: -.2, color: muted)),
    snackBarTheme: SnackBarThemeData(behavior: SnackBarBehavior.floating, shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(22))),
  );
}

IconData get chevron => isIos ? CupertinoIcons.chevron_forward : Icons.chevron_right_rounded;

/// `symbol` is the SF Symbol for iOS; the two icons are for Android.
typedef BarItem = ({String label, String symbol, IconData icon, IconData selectedIcon});
typedef BarAction = ({String label, String symbol, IconData icon, VoidCallback onTap});

class AppScaffold extends StatelessWidget {
  const AppScaffold({super.key, required this.title, required this.body, this.branded = false, this.actions = const [], this.tabs = const [], this.selected = 0, this.onTab});
  final String title;
  final Widget body;
  final bool branded;
  final List<BarAction> actions;
  final List<BarItem> tabs;
  final int selected;
  final ValueChanged<int>? onTab;

  @override
  Widget build(BuildContext context) {
    final inset = MediaQuery.paddingOf(context);
    if (!isIos) {
      final heading = Text(title, maxLines: 2);
      return Scaffold(
        appBar: AppBar(
          title: !branded ? heading : Row(mainAxisSize: MainAxisSize.min, children: [
            Image.asset('assets/brand/navikont.png', width: 32, height: 32, excludeFromSemantics: true),
            const SizedBox(width: 10),
            Flexible(child: heading),
          ]),
          toolbarHeight: 64,
          actions: [for (final a in actions) IconButton(onPressed: a.onTap, tooltip: a.label, icon: Icon(a.icon)), const SizedBox(width: 4)],
        ),
        body: body,
        bottomNavigationBar: tabs.isEmpty ? null : NavigationBar(selectedIndex: selected, onDestinationSelected: onTab, destinations: [for (final t in tabs) NavigationDestination(icon: Icon(t.icon), selectedIcon: Icon(t.selectedIcon), label: t.label)]),
      );
    }
    final canPop = ModalRoute.of(context)?.canPop ?? false;
    return Scaffold(
      // content scrolls below the glass
      extendBody: true,
      extendBodyBehindAppBar: true,
      appBar: PreferredSize(
        preferredSize: const Size.fromHeight(54),
        child: DecoratedBox(
          decoration: BoxDecoration(gradient: LinearGradient(begin: Alignment.topCenter, end: Alignment.bottomCenter, stops: const [0, .7, 1], colors: [ground, ground.withValues(alpha: .85), ground.withValues(alpha: 0)])),
          child: SizedBox(
            height: 54 + inset.top,
            child: SystemBar(
              params: {'title': title, if (branded) 'branded': true, if (canPop) 'back': 'Geri', 'actions': [for (final a in actions) {'label': a.label, 'symbol': a.symbol}]},
              onTap: (i) => i < 0 ? Navigator.maybePop(context) : actions[i].onTap(),
            ),
          ),
        ),
      ),
      body: body,
      bottomNavigationBar: tabs.isEmpty ? null : SizedBox(height: 50 + inset.bottom, child: SystemBar(params: {'tabs': [for (final t in tabs) {'label': t.label, 'symbol': t.symbol}], 'selected': selected}, onTap: onTab!)),
    );
  }
}

/// A UIKit bar. `onTap` receives the tab or button position; the back button is -1.
class SystemBar extends StatefulWidget {
  const SystemBar({super.key, required this.params, required this.onTap});
  final Map<String, Object> params;
  final ValueChanged<int> onTap;
  @override
  State<SystemBar> createState() => _SystemBarState();
}

class _SystemBarState extends State<SystemBar> {
  MethodChannel? _channel;

  // the native view may already be gone while its page closes
  void _update() => _channel?.invokeMethod<void>('update', widget.params).ignore();

  @override
  void didUpdateWidget(SystemBar old) {
    super.didUpdateWidget(old);
    if ('${old.params}' != '${widget.params}') _update();
  }

  @override
  void dispose() {
    _channel?.setMethodCallHandler(null);
    super.dispose();
  }

  @override
  Widget build(BuildContext context) => UiKitView(
        viewType: 'navikont/bar',
        creationParams: {...widget.params, 'tint': accent.toARGB32()},
        creationParamsCodec: const StandardMessageCodec(),
        gestureRecognizers: {Factory<OneSequenceGestureRecognizer>(EagerGestureRecognizer.new)},
        onPlatformViewCreated: (id) {
          _channel = MethodChannel('navikont/bar_$id')
            ..setMethodCallHandler((c) async {
              if (mounted && c.method == 'tap') widget.onTap(c.arguments as int);
            });
          _update();
        },
      );
}

enum AnswerKind { normal, primary, cancel, destructive }

const alertChannel = MethodChannel('navikont/alert');

/// Returns the id of the chosen answer, or null when nothing was chosen.
Future<String?> ask(BuildContext context, {String? title, required String message, required List<(String, String, AnswerKind)> answers}) {
  if (isIos) {
    return alertChannel.invokeMethod<String>('show', {'title': title, 'message': message, 'tint': accent.toARGB32(), 'actions': [for (final (id, label, kind) in answers) {'id': id, 'label': label, 'kind': kind.name}]});
  }
  return showDialog<String>(
    context: context,
    builder: (c) => AlertDialog(title: title == null ? null : Text(title), content: SingleChildScrollView(child: Text(message)), actions: [
      for (final (id, label, kind) in answers)
        if (kind == AnswerKind.primary) FilledButton(onPressed: () => Navigator.pop(c, id), child: Text(label)) else TextButton(style: kind == AnswerKind.destructive ? TextButton.styleFrom(foregroundColor: stop) : null, onPressed: () => Navigator.pop(c, id), child: Text(label)),
    ]),
  );
}

/// A system alert is not a Flutter route, so it has to be closed separately when the session ends.
void closeAlert() {
  if (isIos) alertChannel.invokeMethod<void>('dismiss').ignore();
}

Future<DateTime?> pickDateTime(BuildContext context, {required DateTime initial, required DateTime first, required DateTime last}) async {
  if (isIos) return _wheel(context, CupertinoDatePickerMode.dateAndTime, initial, first, last);
  final day = await showDatePicker(context: context, initialDate: initial, firstDate: first, lastDate: last);
  if (day == null || !context.mounted) return null;
  final t = await showTimePicker(context: context, initialTime: TimeOfDay.fromDateTime(initial));
  return t == null ? null : DateTime(day.year, day.month, day.day, t.hour, t.minute);
}

Future<TimeOfDay?> pickTime(BuildContext context, TimeOfDay initial) async {
  if (!isIos) return showTimePicker(context: context, initialTime: initial);
  final d = await _wheel(context, CupertinoDatePickerMode.time, DateTime(2000, 1, 1, initial.hour, initial.minute), null, null);
  return d == null ? null : TimeOfDay.fromDateTime(d);
}

Future<DateTime?> _wheel(BuildContext context, CupertinoDatePickerMode mode, DateTime initial, DateTime? first, DateTime? last) {
  var value = initial;
  final words = MaterialLocalizations.of(context);
  return showCupertinoModalPopup<DateTime>(
    context: context,
    builder: (c) => Padding(
      padding: EdgeInsets.fromLTRB(8, 0, 8, 8 + MediaQuery.paddingOf(c).bottom),
      child: Material(
        color: Colors.white,
        borderRadius: BorderRadius.circular(34),
        clipBehavior: Clip.antiAlias,
        child: Column(mainAxisSize: MainAxisSize.min, children: [
          Padding(
            padding: const EdgeInsets.fromLTRB(8, 8, 8, 0),
            child: Row(mainAxisAlignment: MainAxisAlignment.spaceBetween, children: [
              CupertinoButton(onPressed: () => Navigator.pop(c), child: Text(words.cancelButtonLabel, style: const TextStyle(color: accent))),
              CupertinoButton(onPressed: () => Navigator.pop(c, value), child: Text(words.okButtonLabel, style: const TextStyle(color: accent, fontWeight: FontWeight.w600))),
            ]),
          ),
          SizedBox(height: 216, child: CupertinoDatePicker(mode: mode, use24hFormat: true, initialDateTime: initial, minimumDate: first, maximumDate: last, onDateTimeChanged: (d) => value = d)),
        ]),
      ),
    ),
  );
}

class Loader extends StatelessWidget {
  const Loader({super.key});
  @override
  Widget build(BuildContext context) => Center(child: isIos ? Semantics(label: 'Yükleniyor', child: const CupertinoActivityIndicator(radius: 14)) : const LoadingIndicator.contained(semanticsLabel: 'Yükleniyor'));
}

/// One answer. iOS marks it with a check mark; Android uses a connected tonal list whose chosen item becomes a pill.
class ChoiceTile<T> extends StatelessWidget {
  const ChoiceTile({super.key, required this.value, required this.label, required this.selected, required this.onTap, this.first = false, this.last = false});
  final T value;
  final String label;
  final bool selected, first, last;
  final VoidCallback onTap;
  @override
  Widget build(BuildContext context) {
    if (isIos) {
      return Semantics(
        inMutuallyExclusiveGroup: true,
        checked: selected,
        child: _IosRow(label: label, onTap: onTap, divider: !last, trailing: Icon(CupertinoIcons.check_mark, size: 22, color: selected ? accent : Colors.transparent)),
      );
    }
    return _tonal(context, selected, first, last, RadioListTile<T>(value: value, title: Text(label), contentPadding: const EdgeInsets.symmetric(horizontal: 12)));
  }
}

class CheckTile extends StatelessWidget {
  const CheckTile({super.key, required this.label, required this.value, required this.onChanged, this.first = true, this.last = true});
  final String label;
  final bool value, first, last;
  final ValueChanged<bool> onChanged;
  @override
  Widget build(BuildContext context) {
    if (isIos) {
      return Semantics(
        checked: value,
        child: _IosRow(label: label, onTap: () => onChanged(!value), divider: !last, leading: Icon(value ? CupertinoIcons.checkmark_circle_fill : CupertinoIcons.circle, size: 26, color: value ? accent : const Color(0xFF8A8A8E))),
      );
    }
    return _tonal(context, value, first, last, CheckboxListTile(value: value, onChanged: (x) => onChanged(x!), title: Text(label), controlAffinity: ListTileControlAffinity.leading, contentPadding: const EdgeInsets.symmetric(horizontal: 12)));
  }
}

Widget _tonal(BuildContext context, bool on, bool first, bool last, Widget child) {
  const big = Radius.circular(20), small = Radius.circular(6);
  return AnimatedContainer(
    duration: MediaQuery.disableAnimationsOf(context) ? Duration.zero : const Duration(milliseconds: 250),
    curve: Curves.easeOutCubic,
    margin: EdgeInsets.only(bottom: last ? 0 : 3),
    clipBehavior: Clip.antiAlias,
    decoration: BoxDecoration(color: on ? _scheme.secondaryContainer : _scheme.surfaceContainer, borderRadius: on ? BorderRadius.circular(28) : BorderRadius.vertical(top: first ? big : small, bottom: last ? big : small)),
    child: Material(type: MaterialType.transparency, child: child),
  );
}

class _IosRow extends StatelessWidget {
  const _IosRow({required this.label, required this.onTap, required this.divider, this.leading, this.trailing});
  final String label;
  final VoidCallback onTap;
  final bool divider;
  final Widget? leading, trailing;
  @override
  Widget build(BuildContext context) => InkWell(
        onTap: onTap,
        child: Container(
          constraints: const BoxConstraints(minHeight: 48),
          padding: const EdgeInsets.symmetric(vertical: 10),
          decoration: BoxDecoration(border: divider ? const Border(bottom: BorderSide(color: Color(0x4D3C3C43), width: .5)) : null),
          child: Row(spacing: 12, children: [?leading, Expanded(child: Text(label)), ?trailing]),
        ),
      );
}
