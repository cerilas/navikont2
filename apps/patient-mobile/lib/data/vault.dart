import 'dart:convert';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';

/// A diary record kept on this device because no server receipt exists for it yet.
class Draft {
  const Draft({required this.id, required this.sessionId, required this.type, required this.detail});
  factory Draft.fromJson(Map<String, dynamic> j) => Draft(id: j['id'], sessionId: j['sessionId'], type: j['type'], detail: Map<String, dynamic>.from(j['detail']));

  /// Also the client event id and the idempotency key, so a replay can never create a second record.
  final String id;
  final String sessionId;
  final String type;
  final Map<String, dynamic> detail;
  Map<String, dynamic> toJson() => {'id': id, 'sessionId': sessionId, 'type': type, 'detail': detail};
}

/// Keychain / Keystore only. Holds the session token and unsent drafts; server data is never written to the device.
abstract class Vault {
  Future<String?> read(String key);
  Future<void> write(String key, String? value);

  static String _drafts(String episodeId) => 'drafts.$episodeId';
  Future<String?> token() => read('session');
  Future<void> setToken(String? t) => write('session', t);
  Future<List<Draft>> drafts(String episodeId) async {
    final raw = await read(_drafts(episodeId));
    return raw == null ? [] : [for (final d in jsonDecode(raw) as List) Draft.fromJson(Map<String, dynamic>.from(d))];
  }

  Future<void> setDrafts(String episodeId, List<Draft> d) => write(_drafts(episodeId), d.isEmpty ? null : jsonEncode(d));
}

class SecureVault extends Vault {
  static const _s = FlutterSecureStorage(aOptions: AndroidOptions(encryptedSharedPreferences: true), iOptions: IOSOptions(accessibility: KeychainAccessibility.unlocked_this_device));
  @override
  Future<String?> read(String key) => _s.read(key: key);
  @override
  Future<void> write(String key, String? value) => value == null ? _s.delete(key: key) : _s.write(key: key, value: value);
}

class MemoryVault extends Vault {
  final Map<String, String> data = {};
  @override
  Future<String?> read(String key) async => data[key];
  @override
  Future<void> write(String key, String? value) async => value == null ? data.remove(key) : data[key] = value;
}
