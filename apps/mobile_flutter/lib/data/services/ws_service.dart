import 'dart:async';
import 'dart:convert';
import 'package:web_socket_channel/web_socket_channel.dart';
import '../../domain/models/core_models.dart';
import '../../domain/models/emergency_models.dart';
import 'api_client.dart';

class ReconnectingWsSubscription {
  ReconnectingWsSubscription({
    required this.target,
    required this.channel,
    required this.apiClient,
    required this.onFrame,
    required this.onSnapshotRequired,
    required this.onRevokeClear,
    this.token,
    this.subjectMemberId,
    this.caseId,
    this.onStatusChanged,
  });

  final ApiTarget target;
  final String channel;
  final ApiClient apiClient;
  final String? token;
  final String? subjectMemberId;
  final String? caseId;
  final void Function(WsFrame frame) onFrame;
  final void Function(String reason) onSnapshotRequired;
  final void Function() onRevokeClear;
  final void Function(String status)? onStatusChanged;

  WebSocketChannel? _channel;
  StreamSubscription<Object?>? _sub;
  Timer? _reconnectTimer;
  int _lastCursor = 0;
  bool _closed = false;
  bool _revoked = false;
  int _attempt = 0;

  String _toWsBase(String httpBase) {
    if (httpBase.startsWith('https://')) return 'wss://${httpBase.substring(8)}';
    if (httpBase.startsWith('http://')) return 'ws://${httpBase.substring(7)}';
    return httpBase;
  }

  void connect() {
    if (_closed || _revoked) return;
    onStatusChanged?.call('CONNECTING');

    final base = _toWsBase(
      target == ApiTarget.core ? apiClient.coreBaseUrl : apiClient.emergencyBaseUrl,
    );
    final query = <String, String>{
      'channel': channel,
      'last_cursor': '$_lastCursor',
      if (token != null && token!.isNotEmpty) 'token': token!,
      if (subjectMemberId != null && subjectMemberId!.isNotEmpty)
        'subject_member_id': subjectMemberId!,
      if (caseId != null && caseId!.isNotEmpty) 'case_id': caseId!,
    };
    final uri = Uri.parse('$base/v2/ws').replace(queryParameters: query);

    try {
      _channel = WebSocketChannel.connect(uri);
      _attempt = 0;
      onStatusChanged?.call('OPEN');
      _sub = _channel!.stream.listen(
        _handleMessage,
        onError: (_) => _scheduleReconnect(),
        onDone: _scheduleReconnect,
        cancelOnError: true,
      );
    } catch (_) {
      _scheduleReconnect();
    }
  }

  void _handleMessage(Object? raw) {
    if (raw == null) return;
    WsFrame frame;
    try {
      frame = WsFrame.fromJson(asJsonMap(jsonDecode(raw.toString())));
    } catch (_) {
      return;
    }

    if (frame.type == 'REVOKE_CLEAR') {
      _revoked = true;
      onStatusChanged?.call('REVOKED');
      onRevokeClear();
      dispose();
      return;
    }

    if (frame.type == 'CONNECTED') {
      final serverCursor = frame.currentCursor ?? 0;
      if (frame.requiresSnapshot || (_lastCursor > 0 && serverCursor > _lastCursor)) {
        onSnapshotRequired('RECONNECT_GAP');
      }
      if (serverCursor > _lastCursor) {
        _lastCursor = serverCursor;
      }
      onFrame(frame);
      return;
    }

    if (frame.type == 'DELTA') {
      final cursor = frame.cursor ?? 0;
      if (cursor <= _lastCursor) return;
      if (_lastCursor > 0 && cursor > _lastCursor + 1) {
        _lastCursor = cursor;
        onSnapshotRequired('SEQ_GAP');
        return;
      }
      _lastCursor = cursor;
      onFrame(frame);
    }
  }

  void _scheduleReconnect() {
    if (_closed || _revoked) return;
    onStatusChanged?.call('CLOSED');
    _attempt += 1;
    final delayMs = (750 * (1 << (_attempt.clamp(0, 4)))).clamp(750, 10000);
    _reconnectTimer?.cancel();
    _reconnectTimer = Timer(Duration(milliseconds: delayMs), connect);
  }

  void dispose() {
    _closed = true;
    _reconnectTimer?.cancel();
    _sub?.cancel();
    _channel?.sink.close();
    _channel = null;
  }
}
