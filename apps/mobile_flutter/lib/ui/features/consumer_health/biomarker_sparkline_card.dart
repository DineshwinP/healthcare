import 'dart:math' as math;
import 'package:material_ui/material_ui.dart';
import '../../../domain/models/core_models.dart';
import '../../core/theme/aarogya_theme.dart';
import '../../core/widgets/shared_widgets.dart';

class BiomarkerSparklineCard extends StatelessWidget {
  const BiomarkerSparklineCard({
    super.key,
    required this.delta,
    this.onInspectSource,
  });

  final BiomarkerDeltaModel delta;
  final void Function(String docId)? onInspectSource;

  @override
  Widget build(BuildContext context) {
    final colors = AarogyaSemanticColors.of(context);
    final accent = delta.isDrifting ? colors.amberDark : colors.successDark;
    final softBg = delta.isDrifting ? colors.amberSoft : colors.successSoft;

    return Semantics(
      label: '${delta.label}: ${delta.deltaLabel}. ${delta.isDrifting ? "Upward drift detected." : "Within baseline."}',
      child: SectionCard(
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: <Widget>[
            Row(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: <Widget>[
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: <Widget>[
                      Text(
                        delta.label,
                        style: Theme.of(context).textTheme.titleMedium?.copyWith(fontWeight: FontWeight.w800),
                      ),
                      const SizedBox(height: 2),
                      Text(
                        delta.deltaLabel,
                        style: Theme.of(context).textTheme.bodySmall?.copyWith(fontWeight: FontWeight.w600),
                      ),
                    ],
                  ),
                ),
                StatusPill(
                  label: delta.isDrifting ? 'DRIFT ALERT' : 'STABLE',
                  icon: delta.isDrifting ? Icons.trending_up_rounded : Icons.check_circle_outline_rounded,
                  background: softBg,
                  foreground: accent,
                ),
              ],
            ),
            const SizedBox(height: 10),
            Wrap(
              spacing: 10,
              runSpacing: 6,
              alignment: WrapAlignment.spaceBetween,
              crossAxisAlignment: WrapCrossAlignment.center,
              children: <Widget>[
                Text(
                  '${delta.latestValue} ${delta.unit}',
                  style: Theme.of(context).textTheme.headlineSmall?.copyWith(
                        fontWeight: FontWeight.w900,
                        color: accent,
                      ),
                ),
                if (delta.thresholdLabel != null)
                  Text(
                    'Target: ${delta.thresholdLabel}',
                    style: Theme.of(context).textTheme.bodySmall?.copyWith(color: AarogyaTokens.textMuted),
                  ),
                if (delta.docId != null && onInspectSource != null)
                  TextButton.icon(
                    onPressed: () => onInspectSource!(delta.docId!),
                    icon: const Icon(Icons.fact_check_outlined, size: 16),
                    label: Text('[Doc #${delta.docId!.length >= 6 ? delta.docId!.substring(0, 6) : delta.docId!}]'),
                  ),
              ],
            ),
            if (delta.series.isNotEmpty) ...<Widget>[
              const SizedBox(height: 10),
              SizedBox(
                height: 78,
                width: double.infinity,
                child: CustomPaint(
                  painter: _SparklinePainter(
                    points: delta.series,
                    threshold: delta.thresholdValue,
                    lineColor: accent,
                    thresholdColor: colors.danger,
                    gridColor: colors.border,
                    labelColor: AarogyaTokens.textMuted,
                  ),
                ),
              ),
              const SizedBox(height: 4),
              Row(
                mainAxisAlignment: MainAxisAlignment.spaceBetween,
                children: delta.series
                    .map(
                      (pt) => Expanded(
                        child: Text(
                          '${pt.label}\n${pt.value}',
                          textAlign: TextAlign.center,
                          style: Theme.of(context).textTheme.labelSmall?.copyWith(color: AarogyaTokens.textMuted),
                        ),
                      ),
                    )
                    .toList(),
              ),
            ],
          ],
        ),
      ),
    );
  }
}

class _SparklinePainter extends CustomPainter {
  _SparklinePainter({
    required this.points,
    required this.threshold,
    required this.lineColor,
    required this.thresholdColor,
    required this.gridColor,
    required this.labelColor,
  });

  final List<BiomarkerPoint> points;
  final double? threshold;
  final Color lineColor;
  final Color thresholdColor;
  final Color gridColor;
  final Color labelColor;

  @override
  void paint(Canvas canvas, Size size) {
    if (points.isEmpty) return;

    final values = points.map((p) => p.value).toList();
    if (threshold != null) values.add(threshold!);
    final minV = values.reduce(math.min) - 0.15;
    final maxV = math.max(values.reduce(math.max) + 0.15, minV + 0.5);

    double yFor(double v) {
      final norm = (v - minV) / (maxV - minV);
      return size.height - 10 - norm * (size.height - 20);
    }

    final gridPaint = Paint()
      ..color = gridColor
      ..strokeWidth = 1;
    canvas.drawLine(Offset(0, size.height - 10), Offset(size.width, size.height - 10), gridPaint);

    if (threshold != null) {
      final ty = yFor(threshold!);
      final threshPaint = Paint()
        ..color = thresholdColor.withValues(alpha: 0.65)
        ..strokeWidth = 1.3;
      for (double dx = 0; dx < size.width; dx += 10) {
        canvas.drawLine(Offset(dx, ty), Offset(math.min(dx + 5, size.width), ty), threshPaint);
      }
    }

    final coords = <Offset>[];
    for (int i = 0; i < points.length; i++) {
      final x = points.length == 1 ? size.width / 2 : 12 + (i / (points.length - 1)) * (size.width - 24);
      coords.add(Offset(x, yFor(points[i].value)));
    }

    if (coords.length >= 2) {
      final areaPath = Path()..moveTo(coords.first.dx, size.height - 10);
      for (final c in coords) {
        areaPath.lineTo(c.dx, c.dy);
      }
      areaPath.lineTo(coords.last.dx, size.height - 10);
      areaPath.close();
      canvas.drawPath(
        areaPath,
        Paint()..color = lineColor.withValues(alpha: 0.12),
      );

      final linePath = Path()..moveTo(coords.first.dx, coords.first.dy);
      for (int i = 1; i < coords.length; i++) {
        linePath.lineTo(coords[i].dx, coords[i].dy);
      }
      canvas.drawPath(
        linePath,
        Paint()
          ..color = lineColor
          ..strokeWidth = 2.6
          ..style = PaintingStyle.stroke
          ..strokeCap = StrokeCap.round
          ..strokeJoin = StrokeJoin.round,
      );
    }

    final dotFill = Paint()..color = lineColor;
    final dotCenter = Paint()..color = Colors.white;
    for (final c in coords) {
      canvas.drawCircle(c, 5, dotFill);
      canvas.drawCircle(c, 2.2, dotCenter);
    }
  }

  @override
  bool shouldRepaint(covariant _SparklinePainter oldDelegate) =>
      oldDelegate.points != points || oldDelegate.threshold != threshold;
}
