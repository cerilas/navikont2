import 'dart:convert';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:navikont_patient/data/api.dart';
import 'package:navikont_patient/data/app_model.dart';
import 'package:navikont_patient/data/vault.dart';

const episode = '11111111-1111-4111-8111-111111111111', session = '22222222-2222-4222-8222-222222222222';
Map<String, dynamic> view([Map<String, dynamic> over = const {}]) => {
      'episodeId': episode, 'version': 3, 'serverTime': '2026-12-27T12:00:00.000Z', 'timezone': 'Europe/Istanbul', 'patient': {'name': 'Sentetik Hasta'}, 'state': 'ACTIVE', 'block': null, 'closureCode': null, 'currentInstruction': null, 'nextAction': 'NONE',
      'modules': {for (var i = 1; i <= 8; i++) 'M$i': i < 3}, 'liveDiary': true, 'exposures': <String>[], 'understanding': <dynamic>[], 'teachbackItems': <String>[],
      'completion': {for (final k in ['m1', 'm2prep', 'm3', 'm4']) k: {'ok': false, 'missingExposures': <String>[], 'unresolved': <String>[]}},
      'plan': {'status': null, 'teachback': null, 'current': null, 'upcoming': null, 'previous': <dynamic>[]}, 'permittedSkills': <String>[], 'realUseSkills': <String>[], 'diaries': <dynamic>[],
      'application': {'startedAt': null, 'day': null, 'due': null, 'dueCompleted': false, 'stepCheckAvailable': false}, 'summaries': <dynamic>[], 'orders': <dynamic>[], 'measurements': <dynamic>[], 'decisions': <dynamic>[], 'holdMessage': null, 'requests': <dynamic>[], 'reminders': <dynamic>[], 'continuationOffer': null,
      ...over,
    };
Map<String, dynamic> openDiary({int hours = 30}) => {'id': session, 'purpose': 'BASELINE', 'status': 'OPEN', 'startedAt': '2026-12-26T06:00:00.000Z', 'elapsedMs': hours * 3600000, 'minimumReached': hours >= 24, 'targetReached': hours >= 72, 'submittedAt': null, 'recordedMs': null, 'summary': {'voids': 0, 'fluids': 0, 'leaks': 0}, 'events': <dynamic>[]};

/// A scripted server: keeps every command it receives and can lose replies.
class FakeServer {
  FakeServer(this.current);
  Map<String, dynamic> current;
  bool offline = false, expired = false;
  final List<Map<String, dynamic>> access = [];
  http.Response Function(String step)? onAccess;
  final List<http.Request> commands = [];
  http.Response Function(http.Request)? onCommand;
  Api get api => Api('http://test', client: MockClient((r) async {
        if (r.method == 'POST' && r.url.path.contains('/episodes/')) commands.add(r);
        if (offline) throw http.ClientException('offline');
        final p = r.url.path;
        if (p.contains('/auth/invite/')) {
          access.add(jsonDecode(r.body));
          final step = p.split('/').last;
          return onAccess?.call(step) ?? json(step == 'challenge' ? {'challengeId': session, 'subject': 'hasta.x', 'phone': '•••• 0001', 'channel': access.last['channel']} : {'token': 't', 'role': 'PATIENT', 'subject': 'hasta.x'});
        }
        if (expired && !p.endsWith('/auth/session')) return json({'error': 'UNAUTHENTICATED'}, 401);
        if (p.endsWith('/auth/session')) return json({'token': 't', 'role': 'PATIENT'});
        if (p.endsWith('/me/episode')) return json({'episodeId': episode});
        if (p.endsWith('/patient-view')) return json(current);
        return onCommand?.call(r) ?? json({'id': 'ok'});
      }));
}

http.Response json(Object body, [int status = 200]) => http.Response.bytes(utf8.encode(jsonEncode(body)), status, headers: {'content-type': 'application/json'});
Future<AppModel> ready(FakeServer s, {MemoryVault? vault}) async {
  final v = vault ?? MemoryVault();
  await v.setToken('t');
  final m = AppModel(s.api, v);
  await m.start();
  return m;
}
