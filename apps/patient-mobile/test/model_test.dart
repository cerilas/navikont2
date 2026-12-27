import 'dart:convert';
import 'package:flutter_test/flutter_test.dart';
import 'package:navikont_patient/data/api.dart';
import 'package:navikont_patient/data/app_model.dart';
import 'package:navikont_patient/data/commands.g.dart';
import 'package:navikont_patient/data/vault.dart';
import 'support.dart';

void main() {
  test('a lost reply is retried with the same key; a new action gets a new key', () async {
    final s = FakeServer(view()), m = await ready(s);
    s.offline = true;
    await expectLater(m.run(Cmd.startApplication()), throwsA(isA<OfflineException>()));
    s.offline = false;
    await m.run(Cmd.startApplication());
    await m.run(Cmd.startApplication());
    final keys = [for (final c in s.commands) c.headers['idempotency-key']];
    expect(keys[0], keys[1]);
    expect(keys[2], isNot(keys[1]));
  });

  test('an offline diary record stays a draft and is replayed once under one id', () async {
    final s = FakeServer(view()), vault = MemoryVault(), m = await ready(s, vault: vault);
    s.offline = true;
    expect(await m.addDiaryEvent(session, 'VOID', diaryDetail(timeStatus: 'EXACT', occurredAt: '2026-12-27T11:00:00Z')), isFalse);
    expect(m.stale, isTrue);
    expect((await vault.drafts(episode)).single.type, 'VOID');
    final restarted = await ready(s..offline = false, vault: vault);
    expect(restarted.drafts, hasLength(1));
    expect(await restarted.sendDrafts(), 0);
    expect(restarted.drafts, isEmpty);
    expect(await vault.drafts(episode), isEmpty);
    final sent = [for (final c in s.commands) (c.headers['idempotency-key'], jsonDecode(c.body)['clientEventId'])];
    expect(sent.toSet(), hasLength(1));
  });

  test('a refused draft is kept for the patient, not dropped', () async {
    final s = FakeServer(view()), m = await ready(s);
    s.offline = true;
    await m.addDiaryEvent(session, 'VOID', diaryDetail(timeStatus: 'UNKNOWN'));
    s
      ..offline = false
      ..onCommand = (_) => json({'error': 'DIARY_NOT_OPEN'}, 409);
    expect(await m.sendDrafts(), 1);
    expect(m.drafts, hasLength(1));
  });

  test('server data is never written to the device; revoked session clears the screen', () async {
    final s = FakeServer(view()), vault = MemoryVault(), m = await ready(s, vault: vault);
    expect(vault.data.keys, ['session']);
    s.onCommand = (_) => json({'error': 'NOT_AUTHENTICATED'}, 401);
    await expectLater(m.run(Cmd.startApplication()), throwsA(isA<ApiException>()));
    expect(m.phase, Phase.signedOut);
    expect(m.view, isEmpty);
    expect(vault.data, isEmpty);
  });

  test('a wrong device clock is corrected from server time', () async {
    final m = AppModel(FakeServer(view()).api, MemoryVault(), deviceNow: () => DateTime.utc(2030));
    m.api.token = 't';
    await m.refresh();
    expect(m.now().toUtc(), DateTime.utc(2026, 12, 27, 12));
  });
}
