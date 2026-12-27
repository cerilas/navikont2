import 'dart:convert';
import 'dart:math';
import 'package:flutter/foundation.dart';
import 'api.dart';
import 'commands.g.dart';
import 'vault.dart';

enum Phase { starting, signedOut, noEpisode, ready, unavailable }

/// Single source of UI state. It only mirrors what the server returned; no clinical state is derived on the device.
class AppModel extends ChangeNotifier {
  AppModel(this.api, this.vault, {DateTime Function()? deviceNow}) : _deviceNow = deviceNow ?? DateTime.now;
  final Api api;
  final Vault vault;
  final DateTime Function() _deviceNow;
  final Random _random = Random.secure();
  final Map<String, String> _keys = {};

  Phase phase = Phase.starting;
  Map<String, dynamic> view = const {};
  List<Draft> drafts = [];
  bool stale = false;
  String? episodeId;
  Duration _offset = Duration.zero;

  /// Server-aligned clock, so a wrong device clock cannot push a record into the future.
  DateTime now() => _deviceNow().add(_offset);
  String newId() {
    final b = List.generate(16, (_) => _random.nextInt(256));
    b[6] = b[6] & 0x0f | 0x40;
    b[8] = b[8] & 0x3f | 0x80;
    final h = b.map((x) => x.toRadixString(16).padLeft(2, '0')).join();
    return '${h.substring(0, 8)}-${h.substring(8, 12)}-${h.substring(12, 16)}-${h.substring(16, 20)}-${h.substring(20)}';
  }

  Future<void> start() async {
    api.token = await vault.token();
    api.token == null ? _to(Phase.signedOut) : await refresh();
  }

  Future<void> login(String subject, String code) async => _signedIn(await api.login(subject, code));

  /// The clinic card, the code sent to the phone and a new password open the account in one step.
  Future<void> activate({required String code, required String challengeId, required String otp, required String password}) async => _signedIn(await api.inviteComplete(code: code, challengeId: challengeId, otp: otp, password: password));

  Future<void> _signedIn(Map<String, dynamic> r) async {
    api.token = r['token'];
    await vault.setToken(api.token);
    await refresh();
  }

  /// Revocation on the server is best effort; the local session always ends.
  Future<void> logout({bool discardDrafts = false}) async {
    if (discardDrafts && episodeId != null) await vault.setDrafts(episodeId!, []);
    try {
      await api.logout();
    } on Exception {
      // the token is dropped below in any case and expires on the server
    }
    await _endSession();
  }

  Future<void> _endSession() async {
    api.token = null;
    await vault.setToken(null);
    view = const {};
    drafts = [];
    episodeId = null;
    _keys.clear();
    _to(Phase.signedOut);
  }

  void _to(Phase p) {
    phase = p;
    notifyListeners();
  }

  Future<void> refresh() async {
    try {
      episodeId = (await api.get('/me/episode'))['episodeId'];
      if (episodeId == null) return _to(Phase.noEpisode);
      final v = await api.get('/episodes/$episodeId/patient-view');
      _offset = DateTime.parse(v['serverTime']).difference(_deviceNow());
      view = v;
      stale = false;
      drafts = await vault.drafts(episodeId!);
      _to(Phase.ready);
    } on OfflineException {
      stale = true;
      _to(view.isEmpty ? Phase.unavailable : Phase.ready);
    } on ApiException catch (e) {
      if (e.status == 401) return _endSession();
      view = const {};
      _to(Phase.unavailable);
    }
  }

  Future<Map<String, dynamic>> content(String key) => api.get('/episodes/$episodeId/content/$key');
  Future<List<dynamic>> simulation() async => (await api.get('/episodes/$episodeId/simulation'))['items'];

  /// The same command keeps its key until the server answers, so a retry after a lost reply is not a second action.
  Future<Map<String, dynamic>> run(Command c, {String? key}) async {
    final print = '${c.path} ${jsonEncode(c.body)}';
    final k = key ?? (_keys[print] ??= newId());
    try {
      final r = await api.run(episodeId!, c, k);
      _keys.remove(print);
      await refresh();
      return r;
    } on ApiException catch (e) {
      _keys.remove(print);
      if (e.status == 401) {
        await _endSession();
      } else if (e.status == 403 || e.status == 409) {
        await refresh(); // show the real state after a refusal
      }
      rethrow;
    } on OfflineException {
      stale = true;
      notifyListeners();
      rethrow;
    }
  }

  /// Returns true when the server confirmed the record, false when it is only stored on this device.
  Future<bool> addDiaryEvent(String sessionId, String type, Map<String, dynamic> detail) => _sendDraft(Draft(id: newId(), sessionId: sessionId, type: type, detail: detail));

  Future<bool> _sendDraft(Draft d) async {
    try {
      await run(Cmd.addDiaryEvent(sessionId: d.sessionId, clientEventId: d.id, type: d.type, detail: d.detail), key: d.id);
      await _setDrafts([...drafts.where((x) => x.id != d.id)]);
      return true;
    } on OfflineException {
      if (!drafts.any((x) => x.id == d.id)) await _setDrafts([...drafts, d]);
      return false;
    }
  }

  Future<void> _setDrafts(List<Draft> d) async {
    drafts = d;
    if (episodeId != null) await vault.setDrafts(episodeId!, d);
    notifyListeners();
  }

  /// Explicit replay. A refused draft stays on the device until the patient removes it.
  Future<int> sendDrafts() async {
    var refused = 0;
    for (final d in [...drafts]) {
      try {
        if (!await _sendDraft(d)) break;
      } on ApiException catch (e) {
        if (e.status == 401) rethrow;
        refused++;
      }
    }
    return refused;
  }

  Future<void> discardDraft(String id) => _setDrafts([...drafts.where((x) => x.id != id)]);
}
