import 'dart:math' as math;
import 'package:material_ui/material_ui.dart';

/// Each shot is rendered locally. A paused or reduced-motion scene is still legible.
class LessonScene extends StatefulWidget {
  const LessonScene({super.key, required this.scene, required this.playing});
  final String scene;
  final bool playing;
  @override
  State<LessonScene> createState() => _LessonSceneState();
}

class _LessonSceneState extends State<LessonScene> with SingleTickerProviderStateMixin {
  late final _motion = AnimationController(vsync: this, duration: const Duration(seconds: 6));
  bool _still = false;
  void _sync() {
    if (widget.playing && !_still) {
      if (!_motion.isAnimating) _motion.repeat();
    } else {
      _motion.stop();
    }
  }

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    _still = MediaQuery.disableAnimationsOf(context);
    _sync();
  }

  @override
  void didUpdateWidget(LessonScene oldWidget) {
    super.didUpdateWidget(oldWidget);
    _sync();
  }

  @override
  void dispose() {
    _motion.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) => ExcludeSemantics(
    child: ClipRRect(
      borderRadius: BorderRadius.circular(20),
      child: AspectRatio(
        aspectRatio: 16 / 9,
        child: RepaintBoundary(
          child: AnimatedSwitcher(
            duration: _still ? Duration.zero : const Duration(milliseconds: 420),
            child: CustomPaint(key: ValueKey(widget.scene), size: Size.infinite, painter: _Artwork(widget.scene, _motion)),
          ),
        ),
      ),
    ),
  );
}

class _Artwork extends CustomPainter {
  _Artwork(this.scene, this.motion) : super(repaint: motion);
  final String scene;
  final Animation<double> motion;
  static const deep = Color(0xff105359), sea = Color(0xff278983), mint = Color(0xffa3ddd0);
  static const peach = Color(0xffffae77), gold = Color(0xffffd382), paper = Color(0xfffffcf2);

  @override
  void paint(Canvas canvas, Size size) {
    canvas.scale(size.width / 320, size.height / 180);
    final t = motion.value * 2 * math.pi, drift = math.sin(t);
    final p = Paint()..strokeCap = StrokeCap.round;
    void dot(double x, double y, double r, Color color) => canvas.drawCircle(Offset(x, y), r, p..color = color);
    void rect(double x, double y, double w, double h, double r, Color color) =>
        canvas.drawRRect(RRect.fromRectAndRadius(Rect.fromLTWH(x, y, w, h), Radius.circular(r)), p..color = color);
    void line(double x, double y, double a, double b, Color c, double w) => canvas.drawLine(
      Offset(x, y),
      Offset(a, b),
      p
        ..color = c
        ..strokeWidth = w,
    );
    final night = scene == 'moon' || scene == 'audio';
    rect(0, 0, 320, 180, 0, night ? const Color(0xff103c48) : const Color(0xffd8f1ee));
    if (night) {
      for (var i = 0; i < 30; i++) {
        dot((i * 61 + 9) % 320.0, (i * 31 + 17) % 102.0, 1 + .6 * math.sin(i + t), paper);
      }
      dot(252, 43, 22, gold);
      dot(261, 36, 20, const Color(0xff103c48));
    } else {
      dot(257, 49 + drift * 3, 28, gold);
      for (final x in [28.0 + drift * 11, 191.0 - drift * 8]) {
        final y = x < 100 ? 47.0 : 28.0;
        rect(x, y, 56, 10, 5, paper);
        dot(x + 26, y, 12, paper);
        dot(x + 39, y, 8, paper);
      }
    }
    for (var i = 0; i < 3; i++) {
      final y = 112.0 + i * 22;
      final wave = Path()
        ..moveTo(0, 180)
        ..lineTo(0, y);
      for (var x = 0.0; x <= 320; x += 4) {
        wave.lineTo(x, y + math.sin(x / 53 + t + i * 2) * 16);
      }
      wave
        ..lineTo(320, 180)
        ..close();
      canvas.drawPath(wave, p..color = (night ? [deep, sea, mint] : [mint, sea, deep])[i]);
    }
    canvas.translate(160, 87 + drift * 3);
    switch (scene) {
      case 'audio':
        for (var i = -20; i <= 20; i++) {
          final a = 3 + math.pow(1 - i.abs() / 22, .6) * (15 + 12 * math.sin(i * .8 + t * 3) + 8 * math.cos(i * 1.9 + t * 2));
          line(i * 6.0, -a, i * 6.0, a, i.abs() < 5 ? gold : paper, 3.5);
        }
      case 'moon' || 'wave':
        if (scene == 'wave') {
          for (var i = 0; i < 3; i++) {
            final path = Path();
            for (var x = -92.0; x <= 92; x += 2) {
              final y = i * 12 - 14 + math.sin(x / 24 + t) * 11;
              if (x == -92) {
                path.moveTo(x, y);
              } else {
                path.lineTo(x, y);
              }
            }
            canvas.drawPath(
              path,
              Paint()
                ..color = [deep, sea, paper][i]
                ..strokeWidth = 5
                ..strokeCap = StrokeCap.round
                ..style = PaintingStyle.stroke,
            );
          }
        }
      case 'book':
        rect(-70, -32, 140, 85, 9, deep);
        for (final side in [-1, 1]) {
          canvas.save();
          canvas.scale(side.toDouble(), 1);
          canvas.skew(0, -.12 - .04 * drift);
          rect(1, -34, 63, 80, 5, paper);
          for (var i = 0; i < 4; i++) {
            line(12, -16 + i * 13, i == 3 ? 35 : 52, -16 + i * 13, i == 0 ? peach : mint, 4);
          }
          canvas.restore();
        }
      case 'calendar' || 'notes':
        rect(-53, -42, 106, 94, 10, deep);
        rect(-49, -46, 98, 92, 9, paper);
        rect(-49, -46, 98, 18, 8, peach);
        for (final x in [-28.0, 28.0]) {
          line(x, -51, x, -37, deep, 5);
        }
        for (var r = 0; r < 3; r++) {
          final y = -13 + r * 20.0;
          if (scene == 'calendar') {
            for (var i = 0; i < 4; i++) {
              dot(-31 + i * 21.0, y, 6, i == r ? sea : mint);
            }
          } else {
            dot(-30, y, 5, sea);
            line(-16, y, 28 + 4 * math.cos(r + t), y, mint, 5);
          }
        }
      case 'water':
        rect(-32, -39, 64, 86, 10, paper);
        final top = -10 + drift * 5;
        rect(-27, top, 54, 42 - top, 6, sea);
        for (var i = 0; i < 6; i++) {
          line(-25, -24 + i * 11.0, -14, -24 + i * 11.0, deep, 2);
        }
        dot(8, top + 12, 4, mint);
        dot(17, top + 23, 3, mint);
      case 'clock':
        dot(0, 0, 50, deep);
        dot(0, 0, 44, paper);
        for (var i = 0; i < 12; i++) {
          dot(36 * math.cos(i * math.pi / 6), 36 * math.sin(i * math.pi / 6), 2, sea);
        }
        line(0, 0, -19, -11, deep, 5);
        line(0, 0, 30 * math.sin(t), -30 * math.cos(t), sea, 4);
        dot(0, 0, 5, peach);
      case 'journey':
        canvas.translate(drift * 12, 0);
        rect(-63, -24, 126, 58, 13, paper);
        rect(-63, 11, 126, 21, 8, peach);
        for (var i = 0; i < 4; i++) {
          rect(-54 + i * 29.0, -16, 23, 20, 4, deep);
        }
        for (final x in [-36.0, 36.0]) {
          dot(x, 34, 12, deep);
          dot(x, 34, 5, mint);
        }
      case 'doctor' || 'people':
        for (final x in [-32.0, 32.0]) {
          final coat = scene == 'doctor' && x > 0;
          rect(
            x - 28,
            3,
            56,
            48,
            19,
            coat
                ? paper
                : x < 0
                ? deep
                : sea,
          );
          dot(x, -19, 22, deep);
          dot(x, -13, 18, x < 0 ? peach : gold);
          if (coat) {
            line(x, 17, x, 33, sea, 5);
            line(x - 8, 25, x + 8, 25, sea, 5);
          }
        }
      default:
        for (var i = 0; i < 3; i++) {
          final x = -62 + i * 62.0, y = (1 - i) * 18.0;
          if (i < 2) line(x, y, x + 62, y - 18, deep, 4);
          dot(x, y, 17 + 3 * math.sin(t - i * 2), paper);
          dot(x, y, 9, i == 1 ? peach : sea);
        }
    }
  }

  @override
  bool shouldRepaint(_Artwork oldDelegate) => oldDelegate.scene != scene || oldDelegate.motion != motion;
}
