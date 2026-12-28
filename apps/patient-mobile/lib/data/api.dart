import 'dart:async';
import 'dart:convert';
import 'dart:isolate';
import 'dart:typed_data';
import 'package:crypto/crypto.dart';
import 'package:http/http.dart' as http;
import 'commands.g.dart';

Future<String> _recordingHash(Uint8List audio) => Isolate.run(() => sha256.convert(audio).toString());

/// The server answered and refused. Never retried automatically.
class ApiException implements Exception {
  const ApiException(this.status, this.code, [this.details]);
  final int status;
  final String code;
  final Object? details;
}

/// No answer was received, so the outcome is unknown. Safe to retry with the same key.
class OfflineException implements Exception {
  const OfflineException();
}

class Api {
  Api(this.baseUrl, {http.Client? client, this.timeout = const Duration(seconds: 15)}) : _client = client ?? http.Client();
  final String baseUrl;
  final Duration timeout;
  final http.Client _client;
  String? token;

  Future<Map<String, dynamic>> _send(String method, String path, {Map<String, dynamic>? body, String? key}) async {
    final request = http.Request(method, Uri.parse('$baseUrl/api/v1$path'))..headers['content-type'] = 'application/json';
    if (token != null) request.headers['authorization'] = 'Bearer $token';
    if (key != null) request.headers['idempotency-key'] = key;
    if (body != null) request.body = jsonEncode(body);
    final http.Response r;
    try {
      r = await http.Response.fromStream(await _client.send(request).timeout(timeout)).timeout(timeout);
    } on Exception {
      throw const OfflineException();
    }
    if (r.statusCode >= 500) throw const OfflineException();
    final Object? data;
    try {
      data = jsonDecode(utf8.decode(r.bodyBytes));
    } on FormatException {
      throw const OfflineException();
    }
    if (r.statusCode >= 400) throw ApiException(r.statusCode, data is Map ? '${data['error']}' : 'BAD_REQUEST', data is Map ? data['details'] : null);
    // the simulation query is a list; everything else is an object
    return data is Map<String, dynamic> ? data : {'items': data};
  }

  Future<Map<String, dynamic>> login(String subject, String code) => _send('POST', '/auth/session', body: {'subject': subject, 'code': code, 'client': 'mobile', 'role': 'PATIENT'});
  Future<Map<String, dynamic>> inviteChallenge(String code, String channel) => _send('POST', '/auth/invite/challenge', body: {'code': code, 'channel': channel});
  Future<Map<String, dynamic>> inviteComplete({required String code, required String challengeId, required String otp, required String password}) => _send('POST', '/auth/invite/complete', body: {'code': code, 'challengeId': challengeId, 'otp': otp, 'password': password});
  Future<void> logout() => _send('POST', '/auth/logout', body: const {});
  Future<Map<String, dynamic>> get(String path) => _send('GET', path);
  // Neither a public WAV nor a signed private URL receives the patient's token.
  Future<Uint8List> podcast(String episode, String key, int version, String digest, int bytes) async {
    final link = await get('/episodes/$episode/content/$key/podcast');
    if (link['version'] != version || link['sha256'] != digest) throw const ApiException(409, 'CONTENT_VERSION_CHANGED');
    final url = link['url'] as String;
    final uri = url == '/podcasts/$key.wav' ? Uri.parse(baseUrl).resolve(url) : Uri.parse(url);
    if (uri.scheme != 'https' || uri.host.isEmpty || uri.userInfo.isNotEmpty || bytes < 45 || bytes > 16 * 1024 * 1024) {
      throw const ApiException(409, 'PODCAST_UNAVAILABLE');
    }
    final response = await _client.send(http.Request('GET', uri)..followRedirects = false).timeout(timeout);
    if (response.statusCode != 200 || (response.contentLength != null && response.contentLength != bytes)) {
      await response.stream.listen(null).cancel();
      throw const ApiException(409, 'PODCAST_UNAVAILABLE');
    }
    final buffer = BytesBuilder(copy: false);
    await for (final chunk in response.stream.timeout(timeout)) {
      if (buffer.length + chunk.length > bytes) throw const FormatException('Recording size mismatch');
      buffer.add(chunk);
    }
    final audio = buffer.takeBytes();
    if (audio.length != bytes || await _recordingHash(audio) != digest) throw const FormatException('Recording checksum mismatch');
    return audio;
  }

  Future<Map<String, dynamic>> run(String episodeId, Command c, String key) => _send('POST', '/episodes/$episodeId${c.path}', body: c.body, key: key);
}
