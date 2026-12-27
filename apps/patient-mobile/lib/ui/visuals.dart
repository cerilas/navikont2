import 'package:material_ui/material_ui.dart';
import 'platform.dart';

/// Decorative only: the heading, instructions and actions stay on an opaque surface.
enum Scene {
  coast('koy', 2.35),
  morning('sabah', 2.25),
  notebook('notlar', 2.8);

  const Scene(this.asset, this.aspect);
  final String asset;
  final double aspect;
}

class SceneCover extends StatelessWidget {
  const SceneCover(this.scene, {super.key});
  final Scene scene;

  @override
  Widget build(BuildContext context) {
    final still = MediaQuery.disableAnimationsOf(context);
    return ExcludeSemantics(
      child: ClipRect(
        child: LayoutBuilder(
          builder: (context, constraints) {
            final width = constraints.maxWidth;
            final height = (width / scene.aspect).clamp(96.0, 240.0);
            return SizedBox(
              height: height,
              child: ColoredBox(
                color: const Color(0xffd9eae6),
                child: TweenAnimationBuilder<double>(
                  tween: Tween(begin: still ? 1.0 : 1.045, end: 1),
                  duration: still ? Duration.zero : const Duration(milliseconds: 1250),
                  curve: Curves.easeOutCubic,
                  builder: (_, zoom, child) => Transform.scale(scale: zoom, child: child),
                  child: Image.asset(
                    'assets/scenes/${scene.asset}.webp',
                    fit: BoxFit.cover,
                    alignment: scene == Scene.morning ? const Alignment(0, .5) : Alignment.center,
                    errorBuilder: (_, _, _) => const Center(child: Icon(Icons.waves_rounded, color: accent, size: 40)),
                  ),
                ),
              ),
            );
          },
        ),
      ),
    );
  }
}

/// Shapes, colour and text identify an action together; colour never grades a record.
typedef Tint = ({IconData icon, Color foreground, Color background});
const _mint = Color(0xffd9f1eb), _blue = Color(0xffe0edff), _peach = Color(0xffffead9), _lilac = Color(0xffebe6fa);
const _marine = Color(0xff255781), _clay = Color(0xff89421e), _violet = Color(0xff574687);

const eventTints = <String, Tint>{
  'VOID': (icon: Icons.water_drop_outlined, foreground: accent, background: _mint),
  'FLUID': (icon: Icons.local_drink_outlined, foreground: _marine, background: _blue),
  'LEAK': (icon: Icons.water_rounded, foreground: _clay, background: _peach),
  'SLEEP_START': (icon: Icons.bedtime_outlined, foreground: _violet, background: _lilac),
  'SLEEP_END': (icon: Icons.wb_sunny_outlined, foreground: _clay, background: Color(0xfffff1c9)),
};
const moduleTints = <int, Tint>{
  1: (icon: Icons.menu_book_rounded, foreground: accent, background: _mint),
  2: (icon: Icons.edit_calendar_outlined, foreground: _marine, background: _blue),
  3: (icon: Icons.assignment_outlined, foreground: _clay, background: _peach),
  4: (icon: Icons.explore_outlined, foreground: _violet, background: _lilac),
};

class Pictogram extends StatelessWidget {
  const Pictogram(this.tint, {super.key});
  final Tint tint;

  @override
  Widget build(BuildContext context) => ExcludeSemantics(
    child: Container(
      width: 42,
      height: 42,
      decoration: BoxDecoration(color: tint.background, borderRadius: BorderRadius.circular(15)),
      child: Icon(tint.icon, color: tint.foreground, size: 23),
    ),
  );
}

/// One diary only. Counts are supplied by the server, which de-duplicates linked events.
class RecordBars extends StatelessWidget {
  const RecordBars(this.summary, {super.key});
  final Map summary;

  @override
  Widget build(BuildContext context) {
    final entries = [
      (label: 'İşeme', count: summary['voids'] as int?, tint: eventTints['VOID']!),
      (label: 'Sıvı', count: summary['fluids'] as int?, tint: eventTints['FLUID']!),
      (label: 'İdrar kaçırma', count: summary['leaks'] as int?, tint: eventTints['LEAK']!),
    ];
    final maximum = entries.fold(0, (n, e) => (e.count ?? 0) > n ? e.count! : n);
    final still = MediaQuery.disableAnimationsOf(context);
    return Column(
      spacing: 14,
      children: [
        for (final e in entries)
          MergeSemantics(
            child: Row(
              spacing: 12,
              children: [
                Pictogram(e.tint),
                Expanded(
                  child: Column(
                    spacing: 5,
                    children: [
                      Row(
                        spacing: 8,
                        children: [
                          Expanded(child: Text(e.label)),
                          Text(e.count?.toString() ?? '—', style: const TextStyle(fontWeight: FontWeight.w700)),
                        ],
                      ),
                      if (maximum > 0 && e.count != null)
                        ExcludeSemantics(
                          child: TweenAnimationBuilder<double>(
                            duration: still ? Duration.zero : const Duration(milliseconds: 450),
                            curve: Curves.easeOutCubic,
                            tween: Tween(begin: 0, end: e.count! / maximum),
                            builder: (_, width, _) => ClipRRect(
                              borderRadius: BorderRadius.circular(5),
                              child: ColoredBox(
                                color: const Color(0xffedf1f3),
                                child: Align(
                                  alignment: Alignment.centerLeft,
                                  child: FractionallySizedBox(
                                    widthFactor: width,
                                    child: Container(height: 7, color: e.tint.foreground),
                                  ),
                                ),
                              ),
                            ),
                          ),
                        ),
                    ],
                  ),
                ),
              ],
            ),
          ),
      ],
    );
  }
}
