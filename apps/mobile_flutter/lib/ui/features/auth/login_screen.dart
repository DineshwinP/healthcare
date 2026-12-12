import 'package:material_ui/material_ui.dart';
import 'package:go_router/go_router.dart';
import '../../../data/services/api_client.dart';
import '../../../domain/models/pilot_constants.dart';
import '../../core/state/app_controller.dart';
import '../../core/theme/aarogya_theme.dart';
import '../../core/widgets/shared_widgets.dart';

class LoginScreen extends StatefulWidget {
  const LoginScreen({super.key, required this.controller});

  final AppController controller;

  @override
  State<LoginScreen> createState() => _LoginScreenState();
}

class _LoginScreenState extends State<LoginScreen> {
  final TextEditingController _phoneCtrl = TextEditingController(text: '+919848000001');
  final TextEditingController _otpCtrl = TextEditingController(text: '123456');
  final TextEditingController _totpCtrl = TextEditingController();
  bool _loading = false;
  bool _otpSent = false;
  String? _error;
  String? _statusNote;

  @override
  void dispose() {
    _phoneCtrl.dispose();
    _otpCtrl.dispose();
    _totpCtrl.dispose();
    super.dispose();
  }

  Future<void> _requestOtp() async {
    setState(() {
      _loading = true;
      _error = null;
      _statusNote = null;
    });
    try {
      final res = await widget.controller.apiClient.requestJson(
        ApiTarget.core,
        '/v2/auth/otp/request',
        method: 'POST',
        body: <String, dynamic>{
          'phone_e164': _phoneCtrl.text.trim(),
          'purpose': 'LOGIN',
        },
      );
      setState(() {
        _otpSent = true;
        final devOtp = res['dev_otp']?.toString() ?? '123456';
        _otpCtrl.text = devOtp;
        _statusNote = 'OTP sent (dev OTP: $devOtp).';
      });
    } on Object catch (e) {
      setState(() => _error = e.toString());
    } finally {
      if (mounted) setState(() => _loading = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    return _LoginScreenBody(
      controller: widget.controller,
      phoneCtrl: _phoneCtrl,
      otpCtrl: _otpCtrl,
      totpCtrl: _totpCtrl,
      otpSent: _otpSent,
      loading: _loading,
      error: _error,
      statusNote: _statusNote,
      onRequestOtp: _requestOtp,
      onUpdate: ({bool? loading, bool? otpSent, String? error, String? statusNote}) {
        setState(() {
          if (loading != null) _loading = loading;
          if (otpSent != null) _otpSent = otpSent;
          _error = error;
          _statusNote = statusNote;
        });
      },
    );
  }
}

class _LoginScreenBody extends StatelessWidget {
  const _LoginScreenBody({
    required this.controller,
    required this.phoneCtrl,
    required this.otpCtrl,
    required this.totpCtrl,
    required this.otpSent,
    required this.loading,
    required this.error,
    required this.statusNote,
    required this.onRequestOtp,
    required this.onUpdate,
  });

  final AppController controller;
  final TextEditingController phoneCtrl;
  final TextEditingController otpCtrl;
  final TextEditingController totpCtrl;
  final bool otpSent;
  final bool loading;
  final String? error;
  final String? statusNote;
  final Future<void> Function() onRequestOtp;
  final void Function({bool? loading, bool? otpSent, String? error, String? statusNote}) onUpdate;

  Future<void> _signInWithPreset(BuildContext context, PilotAccountPreset preset) async {
    onUpdate(loading: true, error: null, statusNote: 'Signing in as ${preset.label}...');
    try {
      await controller.loginWithPhoneOtpAndOptionalMfa(phone: preset.phone);
      if (context.mounted) {
        onUpdate(loading: false, statusNote: 'Signed in as ${preset.label}');
        context.go(preset.destinationPath);
      }
    } on Object catch (e) {
      onUpdate(loading: false, error: e.toString());
    }
  }

  Future<void> _manualSignIn(BuildContext context) async {
    onUpdate(loading: true, error: null);
    try {
      final totp = totpCtrl.text.trim().isEmpty ? null : totpCtrl.text.trim();
      final session = await controller.loginWithPhoneOtpAndOptionalMfa(
        phone: phoneCtrl.text.trim(),
        otpCode: otpCtrl.text.trim(),
        totpCode: totp,
      );
      if (context.mounted) {
        onUpdate(
          loading: false,
          otpSent: true,
          statusNote: 'Authenticated as ${session.role} (${session.subRole})',
        );
      }
    } on Object catch (e) {
      onUpdate(loading: false, error: e.toString());
    }
  }

  Future<void> _fillDevTotp() async {
    final code = await computeTotpCode(PilotIds.devTotpSecretBase32);
    totpCtrl.text = code;
    onUpdate(statusNote: 'Computed current RFC-6238 dev TOTP: $code');
  }

  @override
  Widget build(BuildContext context) {
    return ListenableBuilder(
      listenable: controller,
      builder: (context, _) {
        final colors = AarogyaSemanticColors.of(context);
        final session = controller.session;
        return ListView(
      key: const Key('login_scroll'),
      padding: const EdgeInsets.all(16),
      children: <Widget>[
        WorkspaceHeroCard(
          badge: 'Phone OTP + ABHA + Mandatory B2B TOTP MFA',
          title: 'Identity, Role Switcher & Session Security',
          subtitle:
              'Consumer accounts use Phone 6-digit OTP. All Clinician, Hospital, Pharmacy, Diagnostics, Payer & Governance users verify TOTP MFA.',
          gradientColors: <Color>[colors.brandDark, colors.brandDark],
          actions: <Widget>[
            if (session != null)
              OutlinedButton.icon(
                onPressed: () => controller.setSession(null),
                style: OutlinedButton.styleFrom(
                  foregroundColor: Colors.white,
                  side: const BorderSide(color: Colors.white, width: 1.4),
                ),
                icon: const ExcludeSemantics(child: Icon(Icons.logout, size: 18)),
                label: const Text('Sign Out'),
              ),
          ],
        ),
        const SizedBox(height: 16),
        if (session != null) ...<Widget>[
          Semantics(
            liveRegion: true,
            container: true,
            child: SectionCard(
              tintColor: colors.successSoft,
              borderColor: colors.success,
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: <Widget>[
                  StatusPill(
                    label: 'Verified Active Session',
                    icon: Icons.verified_user,
                    background: Colors.white,
                    foreground: colors.success,
                  ),
                  const SizedBox(height: 8),
                  Text(
                    'Role: ${session.role} · Sub-Role: ${session.subRole}',
                    style: const TextStyle(fontWeight: FontWeight.w800),
                  ),
                  const SizedBox(height: 4),
                  Text(
                    'Actor ID: ${session.userId} · MFA: ${session.mfaVerified ? "VERIFIED" : "OTP"}',
                    style: Theme.of(context).textTheme.bodySmall,
                  ),
                ],
              ),
            ),
          ),
          const SizedBox(height: 16),
        ],
        SectionCard(
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: <Widget>[
              SectionHeading('Manual OTP + TOTP Sign-In', style: Theme.of(context).textTheme.titleLarge),
              const SizedBox(height: 12),
              TextField(
                controller: phoneCtrl,
                keyboardType: TextInputType.phone,
                autofillHints: const <String>[AutofillHints.telephoneNumber],
                textInputAction: TextInputAction.next,
                decoration: const InputDecoration(
                  labelText: 'Phone (E.164)',
                  hintText: '+919848000001',
                ),
              ),
              const SizedBox(height: 10),
              LayoutBuilder(
                builder: (context, constraints) {
                  final otpField = TextField(
                    controller: otpCtrl,
                    keyboardType: TextInputType.number,
                    autofillHints: const <String>[AutofillHints.oneTimeCode],
                    textInputAction: TextInputAction.next,
                    decoration: const InputDecoration(
                      labelText: '6-digit OTP',
                      hintText: '123456',
                    ),
                  );
                  final totpField = TextField(
                    controller: totpCtrl,
                    keyboardType: TextInputType.number,
                    autofillHints: const <String>[AutofillHints.oneTimeCode],
                    textInputAction: TextInputAction.done,
                    decoration: const InputDecoration(
                      labelText: 'B2B TOTP (Optional)',
                      hintText: 'Auto if empty',
                    ),
                  );
                  if (constraints.maxWidth < 460) {
                    return Column(
                      children: <Widget>[
                        otpField,
                        const SizedBox(height: 10),
                        totpField,
                      ],
                    );
                  }
                  return Row(
                    children: <Widget>[
                      Expanded(child: otpField),
                      const SizedBox(width: 10),
                      Expanded(child: totpField),
                    ],
                  );
                },
              ),
              const SizedBox(height: 10),
              Wrap(
                spacing: 8,
                runSpacing: 8,
                children: <Widget>[
                  OutlinedButton.icon(
                    onPressed: loading ? null : onRequestOtp,
                    icon: const ExcludeSemantics(child: Icon(Icons.sms_outlined)),
                    label: Text(otpSent ? 'Resend OTP' : 'Send OTP'),
                  ),
                  FilledButton.icon(
                    key: const Key('manual_login_btn'),
                    onPressed: loading ? null : () => _manualSignIn(context),
                    icon: const ExcludeSemantics(child: Icon(Icons.verified_outlined)),
                    label: Text(loading ? 'Signing In...' : 'Verify OTP & Sign In'),
                  ),
                  OutlinedButton.icon(
                    onPressed: loading ? null : _fillDevTotp,
                    icon: const ExcludeSemantics(child: Icon(Icons.key)),
                    label: const Text('Compute Dev TOTP'),
                  ),
                ],
              ),
              if (statusNote != null) ...<Widget>[
                const SizedBox(height: 10),
                Semantics(
                  liveRegion: true,
                  container: true,
                  child: Row(
                    children: <Widget>[
                      ExcludeSemantics(child: Icon(Icons.info_outline, size: 18, color: colors.brandDark)),
                      const SizedBox(width: 6),
                      Expanded(
                        child: Text(
                          'Info: $statusNote',
                          style: TextStyle(color: colors.brandDark, fontWeight: FontWeight.w600),
                        ),
                      ),
                    ],
                  ),
                ),
              ],
              if (error != null) ...<Widget>[
                const SizedBox(height: 10),
                Semantics(
                  liveRegion: true,
                  container: true,
                  child: Row(
                    children: <Widget>[
                      ExcludeSemantics(child: Icon(Icons.error_outline, size: 18, color: colors.dangerDark)),
                      const SizedBox(width: 6),
                      Expanded(
                        child: Text(
                          'Error: $error',
                          style: TextStyle(color: colors.dangerDark, fontWeight: FontWeight.w600),
                        ),
                      ),
                    ],
                  ),
                ),
              ],
            ],
          ),
        ),
        const SizedBox(height: 16),
        SectionCard(
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: <Widget>[
              SectionHeading('One-Tap Pilot Directory (All 10 Roles)', style: Theme.of(context).textTheme.titleLarge),
              const SizedBox(height: 6),
              Text(
                'Authenticate live via core-api OTP + MFA challenge and open the target mobile workspace.',
                style: Theme.of(context).textTheme.bodySmall,
              ),
              const SizedBox(height: 12),
              ...kPilotAccountPresets.map((preset) {
                return Padding(
                  padding: const EdgeInsets.only(bottom: 8),
                  child: SectionCard(
                    padding: const EdgeInsets.all(12),
                    tintColor: colors.bgSubtle,
                    borderColor: colors.border,
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: <Widget>[
                        Text(preset.label, style: const TextStyle(fontWeight: FontWeight.w800, fontSize: 15)),
                        const SizedBox(height: 4),
                        Text(
                          '${preset.role} · ${preset.subRole} · ${preset.phone}',
                          style: Theme.of(context).textTheme.bodySmall,
                        ),
                        const SizedBox(height: 8),
                        Wrap(
                          spacing: 8,
                          runSpacing: 6,
                          crossAxisAlignment: WrapCrossAlignment.center,
                          children: <Widget>[
                            StatusPill(
                              label: preset.requiresMfa ? 'TOTP MFA Required' : 'OTP Only',
                              icon: preset.requiresMfa ? Icons.security : Icons.sms_outlined,
                              background: Colors.white,
                              foreground: colors.brandDark,
                            ),
                            Semantics(
                              hint: 'Sign in as ${preset.label} with role ${preset.role}',
                              child: FilledButton(
                                onPressed: loading ? null : () => _signInWithPreset(context, preset),
                                child: Text(preset.requiresMfa ? 'Sign In (OTP+MFA)' : 'Sign In'),
                              ),
                            ),
                          ],
                        ),
                      ],
                    ),
                  ),
                );
              }),
            ],
          ),
        ),
      ],
    );
      },
    );
  }
}
