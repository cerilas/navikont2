// Generated from packages/contracts by `pnpm openapi`. Do not edit.
// ignore_for_file: lines_longer_than_80_chars

/// One governed patient command; the path is relative to the current episode.
class Command {
  const Command(this.name, this.path, this.body);
  final String name;
  final String path;
  final Map<String, dynamic> body;
}

abstract final class Cmd {
  static Command setPreference({required String choice}) => Command('setPreference', '/preferences', {'choice': choice});
  static Command declareSafety({required String text, String? occurredAt}) => Command('declareSafety', '/safety-declarations', {'text': text, 'occurredAt': ?occurredAt});
  static Command createRequest({required String kind, required String text, String? occurredAt}) => Command('createRequest', '/requests', {'kind': kind, 'text': text, 'occurredAt': ?occurredAt});
  static Command recordExposure({required String contentKey, String? modality, int? contentVersion}) => Command('recordExposure', '/content-exposures', {'contentKey': contentKey, 'modality': ?modality, 'contentVersion': ?contentVersion});
  static Command answerUnderstanding({required String itemId, required int selectedIndex}) => Command('answerUnderstanding', '/understanding-responses', {'itemId': itemId, 'selectedIndex': selectedIndex});
  static Command submitSimulation({required List<Map<String, dynamic>> answers}) => Command('submitSimulation', '/simulation-runs', {'answers': answers});
  static Command startDiary({required String purpose}) => Command('startDiary', '/diary-sessions', {'purpose': purpose});
  static Command addDiaryEvent({required String sessionId, required String clientEventId, required String type, required Map<String, dynamic> detail}) => Command('addDiaryEvent', '/diary-sessions/$sessionId/events', {'clientEventId': clientEventId, 'type': type, 'detail': detail});
  static Command reviseDiaryEvent({required String eventId, required Map<String, dynamic> detail, String? reason, bool? removed}) => Command('reviseDiaryEvent', '/diary-events/$eventId/revisions', {'detail': detail, 'reason': ?reason, 'removed': ?removed});
  static Command submitDiary({required String sessionId, required bool coverageConfirmed}) => Command('submitDiary', '/diary-sessions/$sessionId/submit', {'coverageConfirmed': coverageConfirmed});
  static Command setReminder({required String kind, required bool enabled, String? localTime, required String devicePermission}) => Command('setReminder', '/notification-preferences', {'kind': kind, 'enabled': enabled, 'localTime': ?localTime, 'devicePermission': devicePermission});
  static Command startApplication() => Command('startApplication', '/application-start', const {});
  static Command recordSummary({String? planApplied, String? urgency, String? skillUse, String? difficulty, String? independentUse}) => Command('recordSummary', '/application-summaries', {'planApplied': ?planApplied, 'urgency': ?urgency, 'skillUse': ?skillUse, 'difficulty': ?difficulty, 'independentUse': ?independentUse});
  static Command recordSelectedEvent({String? occurredAt, String? context, String? skillUse, String? sensationCourse, String? note}) => Command('recordSelectedEvent', '/selected-events', {'occurredAt': ?occurredAt, 'context': ?context, 'skillUse': ?skillUse, 'sensationCourse': ?sensationCourse, 'note': ?note});
  static Command checkStep({String? q1, String? q2, String? q3}) => Command('checkStep', '/plan-step-checks', {'q1': ?q1, 'q2': ?q2, 'q3': ?q3});
  static Command activateStep({required String checkId}) => Command('activateStep', '/step-activations', {'checkId': checkId});
  static Command pauseSupport({required String orderId, required String reason}) => Command('pauseSupport', '/orders/$orderId/pause', {'reason': reason});
  static Command recordOrderEntry({required String orderId, String? occurredAt, required String entry, String? amount}) => Command('recordOrderEntry', '/orders/$orderId/records', {'occurredAt': ?occurredAt, 'entry': entry, 'amount': ?amount});
  static Command answerMeasurement({required String measurementId, required Map<String, dynamic> responses}) => Command('answerMeasurement', '/measurements/$measurementId/responses', {'responses': responses});
  static Command setContinuationPreference({required String preference}) => Command('setContinuationPreference', '/continuation-preference', {'preference': preference});
}

Map<String, dynamic> diaryDetail({String? occurredAt, required String timeStatus, bool? retrospective, String? volumeStatus, int? volumeMl, String? notMeasuredReason, String? sensation, bool? leakLinked, int? fluidAmountMl, String? fluidSource, String? fluidType, String? leakUrgency, String? leakAmount, String? leakContext, String? linkedEventId, bool? firstMorningVoid}) => {'occurredAt': ?occurredAt, 'timeStatus': timeStatus, 'retrospective': ?retrospective, 'volumeStatus': ?volumeStatus, 'volumeMl': ?volumeMl, 'notMeasuredReason': ?notMeasuredReason, 'sensation': ?sensation, 'leakLinked': ?leakLinked, 'fluidAmountMl': ?fluidAmountMl, 'fluidSource': ?fluidSource, 'fluidType': ?fluidType, 'leakUrgency': ?leakUrgency, 'leakAmount': ?leakAmount, 'leakContext': ?leakContext, 'linkedEventId': ?linkedEventId, 'firstMorningVoid': ?firstMorningVoid};
