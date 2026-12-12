import 'dart:convert';
import 'dart:math';
import 'package:cryptography/cryptography.dart';
import 'package:shared_preferences/shared_preferences.dart';
import '../../domain/models/core_models.dart';

class EncryptedPillboxSnapshot {
  final List<DoseOccurrence> occurrences;
  final String lastSyncedAt;

  const EncryptedPillboxSnapshot({
    required this.occurrences,
    required this.lastSyncedAt,
  });
}

class OfflineStore {
  static const String _keyDeviceDek = 'aarogya.device_dek.b64';
  static const String _keySession = 'aarogya.session.v1';
  static const String _keyPrefs = 'aarogya.prefs.v1';
  static const String _prefixPillbox = 'aarogya.pillbox.enc.';
  static const String _prefixDoseQueue = 'aarogya.dose_queue.enc.';
  static const String _prefixEmergencyCard = 'aarogya.ecard.enc.';

  final AesGcm _aesGcm = AesGcm.with256bits();
  final Random _random = Random.secure();

  Future<SecretKey> _getOrCreateDeviceKey(SharedPreferences prefs) async {
    final existing = prefs.getString(_keyDeviceDek);
    if (existing != null && existing.isNotEmpty) {
      return SecretKey(base64Decode(existing));
    }
    final bytes = List<int>.generate(32, (_) => _random.nextInt(256));
    await prefs.setString(_keyDeviceDek, base64Encode(bytes));
    return SecretKey(bytes);
  }

  Future<String> _encryptJson(SharedPreferences prefs, Object payload) async {
    final key = await _getOrCreateDeviceKey(prefs);
    final nonce = List<int>.generate(12, (_) => _random.nextInt(256));
    final plainBytes = utf8.encode(jsonEncode(payload));
    final secretBox = await _aesGcm.encrypt(plainBytes, secretKey: key, nonce: nonce);
    return jsonEncode(<String, dynamic>{
      'n': base64Encode(secretBox.nonce),
      'c': base64Encode(secretBox.cipherText),
      'm': base64Encode(secretBox.mac.bytes),
    });
  }

  Future<Object?> _decryptJson(SharedPreferences prefs, String envelopeStr) async {
    try {
      final map = asJsonMap(jsonDecode(envelopeStr));
      final key = await _getOrCreateDeviceKey(prefs);
      final secretBox = SecretBox(
        base64Decode(map['c']?.toString() ?? ''),
        nonce: base64Decode(map['n']?.toString() ?? ''),
        mac: Mac(base64Decode(map['m']?.toString() ?? '')),
      );
      final clear = await _aesGcm.decrypt(secretBox, secretKey: key);
      return jsonDecode(utf8.decode(clear));
    } catch (_) {
      return null;
    }
  }

  Future<void> saveSession(AuthSession? session) async {
    final prefs = await SharedPreferences.getInstance();
    if (session == null) {
      await prefs.remove(_keySession);
      return;
    }
    await prefs.setString(_keySession, jsonEncode(session.toJson()));
  }

  Future<AuthSession?> loadSession() async {
    final prefs = await SharedPreferences.getInstance();
    final raw = prefs.getString(_keySession);
    if (raw == null || raw.isEmpty) return null;
    try {
      return AuthSession.fromJson(asJsonMap(jsonDecode(raw)));
    } catch (_) {
      return null;
    }
  }

  Future<void> savePreferences({
    required String localeCode,
    required bool seniorMode,
    required bool highContrast,
    required bool offlinePreview,
    required String coreUrl,
    required String emergencyUrl,
  }) async {
    final prefs = await SharedPreferences.getInstance();
    await prefs.setString(
      _keyPrefs,
      jsonEncode(<String, dynamic>{
        'localeCode': localeCode,
        'seniorMode': seniorMode,
        'highContrast': highContrast,
        'offlinePreview': offlinePreview,
        'coreUrl': coreUrl,
        'emergencyUrl': emergencyUrl,
      }),
    );
  }

  Future<Map<String, dynamic>> loadPreferences() async {
    final prefs = await SharedPreferences.getInstance();
    final raw = prefs.getString(_keyPrefs);
    if (raw == null || raw.isEmpty) return <String, dynamic>{};
    try {
      return asJsonMap(jsonDecode(raw));
    } catch (_) {
      return <String, dynamic>{};
    }
  }

  Future<String> saveEncryptedPillbox(
    String memberId,
    List<DoseOccurrence> occurrences, {
    String? lastSyncedAt,
  }) async {
    final synced = lastSyncedAt ?? DateTime.now().toUtc().toIso8601String();
    final prefs = await SharedPreferences.getInstance();
    final sealed = await _encryptJson(prefs, <String, dynamic>{
      'lastSyncedAt': synced,
      'occurrences': occurrences.map((e) => e.toJson()).toList(),
    });
    await prefs.setString('$_prefixPillbox$memberId', sealed);
    return synced;
  }

  Future<EncryptedPillboxSnapshot?> loadEncryptedPillbox(String memberId) async {
    final prefs = await SharedPreferences.getInstance();
    final raw = prefs.getString('$_prefixPillbox$memberId');
    if (raw == null || raw.isEmpty) return null;
    final decrypted = await _decryptJson(prefs, raw);
    if (decrypted == null) return null;
    final map = asJsonMap(decrypted);
    return EncryptedPillboxSnapshot(
      lastSyncedAt: map['lastSyncedAt']?.toString() ?? '',
      occurrences: asJsonMapList(map['occurrences']).map(DoseOccurrence.fromJson).toList(),
    );
  }

  Future<void> enqueueOfflineDose(OfflineDoseAction action) async {
    final existing = await loadQueuedOfflineDoses(action.memberId);
    if (existing.any((e) => e.clientActionId == action.clientActionId)) return;
    final next = <OfflineDoseAction>[...existing, action];
    await _saveQueuedOfflineDoses(action.memberId, next);
  }

  Future<void> removeQueuedOfflineDose(String memberId, String clientActionId) async {
    final existing = await loadQueuedOfflineDoses(memberId);
    final filtered = existing.where((e) => e.clientActionId != clientActionId).toList();
    await _saveQueuedOfflineDoses(memberId, filtered);
  }

  Future<List<OfflineDoseAction>> loadQueuedOfflineDoses(String memberId) async {
    final prefs = await SharedPreferences.getInstance();
    final raw = prefs.getString('$_prefixDoseQueue$memberId');
    if (raw == null || raw.isEmpty) return <OfflineDoseAction>[];
    final decrypted = await _decryptJson(prefs, raw);
    if (decrypted == null) return <OfflineDoseAction>[];
    return asJsonMapList(decrypted).map(OfflineDoseAction.fromJson).toList();
  }

  Future<void> _saveQueuedOfflineDoses(String memberId, List<OfflineDoseAction> items) async {
    final prefs = await SharedPreferences.getInstance();
    final sealed = await _encryptJson(prefs, items.map((e) => e.toJson()).toList());
    await prefs.setString('$_prefixDoseQueue$memberId', sealed);
  }

  Future<void> saveEncryptedEmergencyCard(String memberId, EmergencyCardData card) async {
    final prefs = await SharedPreferences.getInstance();
    final sealed = await _encryptJson(prefs, card.toJson());
    await prefs.setString('$_prefixEmergencyCard$memberId', sealed);
  }

  Future<EmergencyCardData?> loadEncryptedEmergencyCard(String memberId) async {
    final prefs = await SharedPreferences.getInstance();
    final raw = prefs.getString('$_prefixEmergencyCard$memberId');
    if (raw == null || raw.isEmpty) return null;
    final decrypted = await _decryptJson(prefs, raw);
    if (decrypted == null) return null;
    return EmergencyCardData.fromJson(asJsonMap(decrypted));
  }
}
