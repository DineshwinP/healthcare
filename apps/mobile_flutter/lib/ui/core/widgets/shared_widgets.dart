import 'package:material_ui/material_ui.dart';
import 'package:url_launcher/url_launcher.dart';
import '../../../l10n/app_localizations.dart';
import '../state/app_controller.dart';
import '../theme/aarogya_theme.dart';

class SectionHeading extends StatelessWidget {
  const SectionHeading(
    this.text, {
    super.key,
    this.style,
  });

  final String text;
  final TextStyle? style;

  @override
  Widget build(BuildContext context) {
    return Semantics(
      header: true,
      child: Text(
        text,
        style: style ?? Theme.of(context).textTheme.titleMedium,
      ),
    );
  }
}

class SectionHeaderRow extends StatelessWidget {
  const SectionHeaderRow({
    super.key,
    required this.title,
    this.actionLabel,
    this.onAction,
  });

  final String title;
  final String? actionLabel;
  final VoidCallback? onAction;

  @override
  Widget build(BuildContext context) {
    return Row(
      mainAxisAlignment: MainAxisAlignment.spaceBetween,
      crossAxisAlignment: CrossAxisAlignment.center,
      children: <Widget>[
        Expanded(
          child: SectionHeading(
            title,
            style: Theme.of(context).textTheme.titleLarge,
          ),
        ),
        if (actionLabel != null && onAction != null)
          TextButton(
            onPressed: onAction,
            child: Text('$actionLabel ›'),
          ),
      ],
    );
  }
}

class ModernBottomSheetHandle extends StatelessWidget {
  const ModernBottomSheetHandle({super.key});

  @override
  Widget build(BuildContext context) {
    final colors = AarogyaSemanticColors.of(context);
    return Center(
      child: Container(
        width: 40,
        height: 4,
        margin: const EdgeInsets.only(top: 6, bottom: 10),
        decoration: BoxDecoration(
          color: colors.borderStrong,
          borderRadius: BorderRadius.circular(999),
        ),
      ),
    );
  }
}

class LivePulseDot extends StatefulWidget {
  const LivePulseDot({
    super.key,
    required this.color,
    this.size = 10,
  });

  final Color color;
  final double size;

  @override
  State<LivePulseDot> createState() => _LivePulseDotState();
}

class _LivePulseDotState extends State<LivePulseDot> with SingleTickerProviderStateMixin {
  late final AnimationController _anim = AnimationController(
    vsync: this,
    duration: const Duration(milliseconds: 1400),
  );

  bool get _shouldAnimate =>
      !MediaQuery.disableAnimationsOf(context) &&
      !WidgetsBinding.instance.runtimeType.toString().contains('Test');

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    if (!_shouldAnimate) {
      _anim.stop();
    } else if (!_anim.isAnimating) {
      _anim.repeat(reverse: true);
    }
  }

  @override
  void dispose() {
    _anim.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final animate = _shouldAnimate;
    return ExcludeSemantics(
      child: SizedBox(
        width: widget.size * 2.2,
        height: widget.size * 2.2,
        child: Center(
          child: Stack(
            alignment: Alignment.center,
            children: <Widget>[
              if (animate)
                FadeTransition(
                  opacity: Tween<double>(begin: 0.15, end: 0.5).animate(_anim),
                  child: ScaleTransition(
                    scale: Tween<double>(begin: 1.0, end: 2.0).animate(_anim),
                    child: Container(
                      width: widget.size,
                      height: widget.size,
                      decoration: BoxDecoration(
                        shape: BoxShape.circle,
                        color: widget.color.withValues(alpha: 0.35),
                      ),
                    ),
                  ),
                )
              else
                Container(
                  width: widget.size * 1.7,
                  height: widget.size * 1.7,
                  decoration: BoxDecoration(
                    shape: BoxShape.circle,
                    color: widget.color.withValues(alpha: 0.25),
                  ),
                ),
              Container(
                width: widget.size,
                height: widget.size,
                decoration: BoxDecoration(
                  shape: BoxShape.circle,
                  color: widget.color,
                  border: Border.all(color: Colors.white, width: 1.5),
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }
}

class FloatingPillSearchBar extends StatelessWidget {
  const FloatingPillSearchBar({
    super.key,
    required this.hintText,
    required this.onTap,
    required this.onVoiceTap,
    this.voiceTooltip = 'Open 9-language Voice Assist',
  });

  final String hintText;
  final VoidCallback onTap;
  final VoidCallback onVoiceTap;
  final String voiceTooltip;

  @override
  Widget build(BuildContext context) {
    final colors = AarogyaSemanticColors.of(context);
    return Container(
      decoration: BoxDecoration(
        color: Colors.white,
        borderRadius: BorderRadius.circular(999),
        border: Border.all(
          color: colors.highContrastActive ? colors.borderStrong : colors.border,
          width: colors.highContrastActive ? 1.8 : 1.2,
        ),
        boxShadow: colors.highContrastActive ? null : AarogyaTokens.cardShadows,
      ),
      child: Row(
        children: <Widget>[
          Expanded(
            child: InkWell(
              borderRadius: BorderRadius.circular(999),
              onTap: onTap,
              child: ConstrainedBox(
                constraints: const BoxConstraints(minHeight: 52),
                child: Padding(
                  padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 10),
                  child: Row(
                    children: <Widget>[
                      ExcludeSemantics(
                        child: Icon(Icons.search_rounded, color: colors.brandDark, size: 22),
                      ),
                      const SizedBox(width: 10),
                      Expanded(
                        child: Text(
                          hintText,
                          maxLines: 1,
                          overflow: TextOverflow.ellipsis,
                          style: TextStyle(
                            color: Theme.of(context).textTheme.bodySmall?.color,
                            fontWeight: FontWeight.w500,
                          ),
                        ),
                      ),
                    ],
                  ),
                ),
              ),
            ),
          ),
          Container(
            width: 1,
            height: 24,
            color: colors.border,
          ),
          IconButton(
            key: const Key('search_bar_voice_btn'),
            tooltip: voiceTooltip,
            onPressed: onVoiceTap,
            icon: Icon(Icons.mic_none_rounded, color: colors.dangerDark),
          ),
        ],
      ),
    );
  }
}

class BentoServiceTile extends StatelessWidget {
  const BentoServiceTile({
    super.key,
    required this.title,
    required this.subtitle,
    required this.icon,
    required this.accentColor,
    required this.softBgColor,
    required this.onTap,
    this.badgeText,
  });

  final String title;
  final String subtitle;
  final IconData icon;
  final Color accentColor;
  final Color softBgColor;
  final VoidCallback onTap;
  final String? badgeText;

  @override
  Widget build(BuildContext context) {
    final colors = AarogyaSemanticColors.of(context);
    return MergeSemantics(
      child: Container(
        decoration: BoxDecoration(
          borderRadius: BorderRadius.circular(22),
          color: Colors.white,
          border: Border.all(
            color: colors.highContrastActive ? colors.borderStrong : colors.border,
            width: colors.highContrastActive ? 1.8 : 1,
          ),
          boxShadow: colors.highContrastActive ? null : AarogyaTokens.cardShadows,
        ),
        child: Material(
          color: Colors.transparent,
          borderRadius: BorderRadius.circular(22),
          clipBehavior: Clip.antiAlias,
          child: InkWell(
            onTap: onTap,
            child: Container(
              padding: const EdgeInsets.all(14),
              decoration: BoxDecoration(
                gradient: LinearGradient(
                  colors: <Color>[softBgColor.withValues(alpha: 0.65), Colors.white],
                  begin: Alignment.topLeft,
                  end: Alignment.bottomRight,
                ),
              ),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: <Widget>[
                  Wrap(
                    spacing: 6,
                    runSpacing: 6,
                    crossAxisAlignment: WrapCrossAlignment.center,
                    alignment: WrapAlignment.spaceBetween,
                    children: <Widget>[
                      ExcludeSemantics(
                        child: Container(
                          width: 44,
                          height: 44,
                          decoration: BoxDecoration(
                            color: Colors.white,
                            borderRadius: BorderRadius.circular(14),
                            border: Border.all(color: accentColor.withValues(alpha: 0.28)),
                          ),
                          child: Icon(icon, color: accentColor, size: 24),
                        ),
                      ),
                      if (badgeText != null)
                        Container(
                          padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 4),
                          decoration: BoxDecoration(
                            color: Colors.white,
                            borderRadius: BorderRadius.circular(999),
                            border: Border.all(color: accentColor.withValues(alpha: 0.35)),
                          ),
                          child: Text(
                            badgeText!,
                            style: TextStyle(
                              color: accentColor,
                              fontWeight: FontWeight.w800,
                              fontSize: 11.5,
                            ),
                          ),
                        ),
                    ],
                  ),
                  const SizedBox(height: 12),
                  Text(
                    title,
                    style: const TextStyle(
                      fontWeight: FontWeight.w800,
                      fontSize: 15.5,
                      height: 1.2,
                    ),
                  ),
                  const SizedBox(height: 4),
                  Text(
                    subtitle,
                    style: Theme.of(context).textTheme.bodySmall,
                  ),
                ],
              ),
            ),
          ),
        ),
      ),
    );
  }
}

class StickyBottomCartBar extends StatelessWidget {
  const StickyBottomCartBar({
    super.key,
    required this.itemCount,
    required this.totalLabel,
    required this.countdownLabel,
    required this.ctaLabel,
    required this.onCheckout,
    this.disabled = false,
  });

  final int itemCount;
  final String totalLabel;
  final String countdownLabel;
  final String ctaLabel;
  final VoidCallback? onCheckout;
  final bool disabled;

  @override
  Widget build(BuildContext context) {
    final colors = AarogyaSemanticColors.of(context);
    return Semantics(
      container: true,
      liveRegion: true,
      child: Container(
        padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 12),
        decoration: BoxDecoration(
          gradient: LinearGradient(
            colors: <Color>[colors.brandDark, colors.successDark],
            begin: Alignment.centerLeft,
            end: Alignment.centerRight,
          ),
          borderRadius: BorderRadius.circular(20),
          boxShadow: const <BoxShadow>[
            BoxShadow(
              color: Color(0x330F766E),
              blurRadius: 16,
              offset: Offset(0, 6),
            ),
          ],
        ),
        child: Wrap(
          spacing: 12,
          runSpacing: 8,
          alignment: WrapAlignment.spaceBetween,
          crossAxisAlignment: WrapCrossAlignment.center,
          children: <Widget>[
            Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              mainAxisSize: MainAxisSize.min,
              children: <Widget>[
                Text(
                  '$itemCount item${itemCount == 1 ? "" : "s"} · $totalLabel',
                  style: const TextStyle(
                    color: Colors.white,
                    fontWeight: FontWeight.w800,
                    fontSize: 15.5,
                  ),
                ),
                Text(
                  countdownLabel,
                  style: const TextStyle(
                    color: Colors.white,
                    fontWeight: FontWeight.w600,
                    fontSize: 12.5,
                  ),
                ),
              ],
            ),
            FilledButton.icon(
              onPressed: disabled ? null : onCheckout,
              style: FilledButton.styleFrom(
                backgroundColor: Colors.white,
                foregroundColor: colors.brandDark,
              ),
              icon: const ExcludeSemantics(child: Icon(Icons.shopping_bag_outlined, size: 18)),
              label: Text(ctaLabel),
            ),
          ],
        ),
      ),
    );
  }
}

class EmergencyStrip112 extends StatelessWidget {
  const EmergencyStrip112({
    super.key,
    required this.onDialTriggered,
  });

  final void Function(String number) onDialTriggered;

  Future<void> _dial(BuildContext context, String number) async {
    onDialTriggered('Dialing $number emergency services');
    final uri = Uri(scheme: 'tel', path: number);
    try {
      await launchUrl(uri);
    } catch (_) {
      if (context.mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(content: Text('Direct emergency dial: tel:$number')),
        );
      }
    }
  }

  @override
  Widget build(BuildContext context) {
    final l10n = AppLocalizations.of(context);
    final colors = AarogyaSemanticColors.of(context);
    return Semantics(
      container: true,
      explicitChildNodes: true,
      label: 'Global Emergency Direct Dial Strip',
      child: Material(
        color: colors.dangerDark,
        child: SafeArea(
          bottom: false,
          child: Padding(
            padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 5),
            child: Wrap(
              spacing: 8,
              runSpacing: 6,
              alignment: WrapAlignment.spaceBetween,
              crossAxisAlignment: WrapCrossAlignment.center,
              children: <Widget>[
                Row(
                  mainAxisSize: MainAxisSize.min,
                  children: <Widget>[
                    const LivePulseDot(color: Colors.white, size: 8),
                    const SizedBox(width: 4),
                    Flexible(
                      child: Text(
                        l10n.shellEmergencyStrip,
                        style: const TextStyle(
                          color: Colors.white,
                          fontWeight: FontWeight.w700,
                          fontSize: 12.5,
                        ),
                      ),
                    ),
                  ],
                ),
                Wrap(
                  spacing: 8,
                  runSpacing: 6,
                  children: <Widget>[
                    FilledButton.icon(
                      key: const Key('dial_112_btn'),
                      onPressed: () => _dial(context, '112'),
                      style: FilledButton.styleFrom(
                        backgroundColor: Colors.white,
                        foregroundColor: colors.dangerDark,
                        padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 8),
                        shape: const StadiumBorder(),
                      ),
                      icon: const ExcludeSemantics(child: Icon(Icons.phone, size: 16)),
                      label: Text(l10n.shellDial112),
                    ),
                    OutlinedButton.icon(
                      key: const Key('dial_108_btn'),
                      onPressed: () => _dial(context, '108'),
                      style: OutlinedButton.styleFrom(
                        foregroundColor: Colors.white,
                        backgroundColor: colors.danger,
                        side: const BorderSide(color: Colors.white, width: 1.5),
                        padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 8),
                        shape: const StadiumBorder(),
                      ),
                      icon: const ExcludeSemantics(child: Icon(Icons.local_hospital, size: 16)),
                      label: Text(l10n.shellDial108),
                    ),
                  ],
                ),
              ],
            ),
          ),
        ),
      ),
    );
  }
}

class OfflineStatusBanner extends StatelessWidget {
  const OfflineStatusBanner({super.key, required this.lastSyncedAt});

  final String? lastSyncedAt;

  @override
  Widget build(BuildContext context) {
    final l10n = AppLocalizations.of(context);
    final colors = AarogyaSemanticColors.of(context);
    return Semantics(
      container: true,
      liveRegion: true,
      child: Container(
        width: double.infinity,
        padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 8),
        decoration: BoxDecoration(
          color: colors.amberSoft,
          border: Border(bottom: BorderSide(color: colors.amberBorder, width: 1.4)),
        ),
        child: Row(
          children: <Widget>[
            ExcludeSemantics(child: Icon(Icons.wifi_off, color: colors.amberDark, size: 18)),
            const SizedBox(width: 8),
            Expanded(
              child: Text(
                '${l10n.statesDegradedPrefix}: ${lastSyncedAt ?? "Cached locally"} · Checkout & stock locks disabled offline',
                style: TextStyle(
                  color: colors.amberDark,
                  fontWeight: FontWeight.w700,
                ),
              ),
            ),
          ],
        ),
      ),
    );
  }
}

class SectionCard extends StatelessWidget {
  const SectionCard({
    super.key,
    required this.child,
    this.tintColor,
    this.borderColor,
    this.padding = const EdgeInsets.all(16),
    this.onTap,
  });

  final Widget child;
  final Color? tintColor;
  final Color? borderColor;
  final EdgeInsetsGeometry padding;
  final VoidCallback? onTap;

  @override
  Widget build(BuildContext context) {
    final colors = AarogyaSemanticColors.of(context);
    final resolvedBorder = borderColor ?? colors.border;
    return Container(
      decoration: BoxDecoration(
        color: tintColor ?? Theme.of(context).cardTheme.color ?? Colors.white,
        borderRadius: BorderRadius.circular(22),
        border: Border.all(
          color: resolvedBorder,
          width: (borderColor != null || colors.highContrastActive) ? 1.6 : 1,
        ),
        boxShadow: colors.highContrastActive ? null : AarogyaTokens.cardShadows,
      ),
      child: Material(
        color: Colors.transparent,
        borderRadius: BorderRadius.circular(22),
        clipBehavior: Clip.antiAlias,
        child: onTap != null
            ? InkWell(
                onTap: onTap,
                child: Padding(padding: padding, child: child),
              )
            : Padding(
                padding: padding,
                child: child,
              ),
      ),
    );
  }
}

class StatusPill extends StatelessWidget {
  const StatusPill({
    super.key,
    required this.label,
    required this.icon,
    this.background = AarogyaTokens.brandSoft,
    this.foreground = AarogyaTokens.brandDark,
  });

  final String label;
  final IconData icon;
  final Color background;
  final Color foreground;

  @override
  Widget build(BuildContext context) {
    return MergeSemantics(
      child: Container(
        padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 5),
        decoration: BoxDecoration(
          color: background,
          borderRadius: BorderRadius.circular(999),
          border: AarogyaSemanticColors.of(context).highContrastActive
              ? Border.all(color: foreground, width: 1.4)
              : null,
        ),
        child: Row(
          mainAxisSize: MainAxisSize.min,
          children: <Widget>[
            ExcludeSemantics(child: Icon(icon, size: 14, color: foreground)),
            const SizedBox(width: 5),
            Flexible(
              child: Text(
                label,
                softWrap: true,
                style: TextStyle(
                  color: foreground,
                  fontWeight: FontWeight.w700,
                  fontSize: 12.5,
                ),
              ),
            ),
          ],
        ),
      ),
    );
  }
}

class StateBoundary extends StatelessWidget {
  const StateBoundary({
    super.key,
    required this.isLoading,
    required this.isEmpty,
    required this.child,
    this.errorText,
    this.emptyTitle = 'No records found yet',
    this.emptySubtitle = 'Pull down or tap refresh to load from live backend services.',
    this.onRetry,
  });

  final bool isLoading;
  final bool isEmpty;
  final String? errorText;
  final String emptyTitle;
  final String emptySubtitle;
  final VoidCallback? onRetry;
  final Widget child;

  @override
  Widget build(BuildContext context) {
    final l10n = AppLocalizations.of(context);
    final colors = AarogyaSemanticColors.of(context);

    if (isLoading) {
      return Semantics(
        container: true,
        liveRegion: true,
        child: SectionCard(
          child: Padding(
            padding: const EdgeInsets.symmetric(vertical: 28),
            child: Center(
              child: Column(
                mainAxisSize: MainAxisSize.min,
                children: <Widget>[
                  CircularProgressIndicator(semanticsLabel: l10n.statesLoading),
                  const SizedBox(height: 12),
                  Text(l10n.statesLoading),
                ],
              ),
            ),
          ),
        ),
      );
    }

    if (errorText != null && errorText!.isNotEmpty) {
      return Semantics(
        container: true,
        liveRegion: true,
        child: SectionCard(
          tintColor: colors.dangerSoft,
          borderColor: colors.dangerDark,
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: <Widget>[
              Row(
                children: <Widget>[
                  ExcludeSemantics(child: Icon(Icons.error_outline, color: colors.dangerDark)),
                  const SizedBox(width: 8),
                  Expanded(
                    child: SectionHeading(
                      '${l10n.statesErrorPrefix}:',
                      style: TextStyle(
                        fontWeight: FontWeight.w800,
                        color: colors.dangerDark,
                      ),
                    ),
                  ),
                ],
              ),
              const SizedBox(height: 8),
              Text(errorText!, style: TextStyle(color: colors.dangerDark)),
              if (onRetry != null) ...<Widget>[
                const SizedBox(height: 12),
                OutlinedButton.icon(
                  onPressed: onRetry,
                  icon: const ExcludeSemantics(child: Icon(Icons.refresh)),
                  label: Text(l10n.statesRetry),
                ),
              ],
            ],
          ),
        ),
      );
    }

    if (isEmpty) {
      return SectionCard(
        child: Column(
          children: <Widget>[
            ExcludeSemantics(child: Icon(Icons.inbox_outlined, size: 36, color: AarogyaTokens.textMuted)),
            const SizedBox(height: 8),
            SectionHeading(emptyTitle, style: Theme.of(context).textTheme.titleMedium),
            const SizedBox(height: 4),
            Text(
              emptySubtitle,
              textAlign: TextAlign.center,
              style: Theme.of(context).textTheme.bodySmall,
            ),
            if (onRetry != null) ...<Widget>[
              const SizedBox(height: 12),
              FilledButton.icon(
                onPressed: onRetry,
                icon: const ExcludeSemantics(child: Icon(Icons.sync)),
                label: Text(l10n.statesEmptyCta),
              ),
            ],
          ],
        ),
      );
    }

    return child;
  }
}

class WorkspaceHeroCard extends StatelessWidget {
  const WorkspaceHeroCard({
    super.key,
    required this.badge,
    required this.title,
    required this.subtitle,
    this.gradientColors = const <Color>[AarogyaTokens.brand, AarogyaTokens.brandDark],
    this.actions = const <Widget>[],
  });

  final String badge;
  final String title;
  final String subtitle;
  final List<Color> gradientColors;
  final List<Widget> actions;

  @override
  Widget build(BuildContext context) {
    return Container(
      width: double.infinity,
      padding: const EdgeInsets.all(18),
      decoration: BoxDecoration(
        borderRadius: BorderRadius.circular(24),
        gradient: LinearGradient(
          colors: gradientColors,
          begin: Alignment.topLeft,
          end: Alignment.bottomRight,
        ),
        boxShadow: const <BoxShadow>[
          BoxShadow(
            color: Color(0x1F0F172A),
            blurRadius: 20,
            offset: Offset(0, 8),
          ),
        ],
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: <Widget>[
          Container(
            padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 5),
            decoration: BoxDecoration(
              color: Colors.black.withValues(alpha: 0.28),
              borderRadius: BorderRadius.circular(999),
            ),
            child: Text(
              badge,
              style: const TextStyle(
                color: Colors.white,
                fontWeight: FontWeight.w700,
                fontSize: 12,
              ),
            ),
          ),
          const SizedBox(height: 10),
          Semantics(
            header: true,
            child: Text(
              title,
              style: const TextStyle(
                color: Colors.white,
                fontWeight: FontWeight.w800,
                fontSize: 20,
                height: 1.2,
              ),
            ),
          ),
          const SizedBox(height: 6),
          Text(
            subtitle,
            style: const TextStyle(
              color: Colors.white,
              fontSize: 14,
              height: 1.35,
            ),
          ),
          if (actions.isNotEmpty) ...<Widget>[
            const SizedBox(height: 14),
            Wrap(spacing: 10, runSpacing: 8, children: actions),
          ],
        ],
      ),
    );
  }
}

class QuickRoleAuthCard extends StatefulWidget {
  const QuickRoleAuthCard({
    super.key,
    required this.controller,
    required this.roleLabel,
    required this.phone,
    this.onSignedIn,
  });

  final AppController controller;
  final String roleLabel;
  final String phone;
  final VoidCallback? onSignedIn;

  @override
  State<QuickRoleAuthCard> createState() => _QuickRoleAuthCardState();
}

class _QuickRoleAuthCardState extends State<QuickRoleAuthCard> {
  bool _busy = false;
  String? _err;

  Future<void> _signIn() async {
    setState(() {
      _busy = true;
      _err = null;
    });
    try {
      await widget.controller.loginWithPhoneOtpAndOptionalMfa(phone: widget.phone);
      widget.onSignedIn?.call();
    } on Object catch (e) {
      setState(() => _err = e.toString());
    } finally {
      if (mounted) {
        setState(() => _busy = false);
      }
    }
  }

  @override
  Widget build(BuildContext context) {
    final session = widget.controller.session;
    final alreadyCorrect = session != null;
    final colors = AarogyaSemanticColors.of(context);
    return SectionCard(
      tintColor: alreadyCorrect ? colors.brandSoft : colors.amberSoft,
      borderColor: alreadyCorrect ? colors.brandDark : colors.amberBorder,
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: <Widget>[
          Row(
            children: <Widget>[
              ExcludeSemantics(
                child: Icon(
                  alreadyCorrect ? Icons.verified_user : Icons.lock_outline,
                  color: alreadyCorrect ? colors.brandDark : colors.amberDark,
                ),
              ),
              const SizedBox(width: 8),
              Expanded(
                child: Text(
                  alreadyCorrect
                      ? 'Active Session: ${session.role}${session.subRole == "NONE" ? "" : " · ${session.subRole}"}'
                      : 'Sign In Required for ${widget.roleLabel}',
                  style: const TextStyle(fontWeight: FontWeight.w800),
                ),
              ),
            ],
          ),
          const SizedBox(height: 6),
          Text(
            'Tap below for live OTP + TOTP authentication against core-api.',
            style: Theme.of(context).textTheme.bodySmall,
          ),
          if (_err != null) ...<Widget>[
            const SizedBox(height: 8),
            Semantics(
              container: true,
              liveRegion: true,
              child: Row(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: <Widget>[
                  ExcludeSemantics(
                    child: Icon(Icons.error_outline, size: 18, color: colors.dangerDark),
                  ),
                  const SizedBox(width: 6),
                  Expanded(
                    child: Text(
                      'Error: $_err',
                      style: TextStyle(color: colors.dangerDark, fontWeight: FontWeight.w700),
                    ),
                  ),
                ],
              ),
            ),
          ],
          const SizedBox(height: 10),
          FilledButton.icon(
            onPressed: _busy ? null : _signIn,
            icon: _busy
                ? const ExcludeSemantics(
                    child: SizedBox(
                      width: 16,
                      height: 16,
                      child: CircularProgressIndicator(strokeWidth: 2, color: Colors.white),
                    ),
                  )
                : const ExcludeSemantics(child: Icon(Icons.login)),
            label: Text(alreadyCorrect ? 'Switch to ${widget.roleLabel}' : 'Sign In as ${widget.roleLabel}'),
          ),
        ],
      ),
    );
  }
}
