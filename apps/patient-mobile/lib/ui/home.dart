import 'package:material_ui/material_ui.dart';
import '../copy.dart';
import '../data/app_model.dart';
import '../data/commands.g.dart';
import 'common.dart';
import 'diary.dart';
import 'learn.dart';
import 'practice.dart';
import 'support.dart';

class HomeTab extends StatelessWidget {
  const HomeTab({super.key, required this.openHelp});
  final VoidCallback openHelp;

  @override
  Widget build(BuildContext context) {
    final m = Model.of(context), v = m.view, modules = v['modules'] as Map, app = v['application'] as Map, orders = v['orders'] as List;
    return PageBody(children: [
      ...statusNotices(m),
      Wrap(alignment: WrapAlignment.spaceBetween, crossAxisAlignment: WrapCrossAlignment.center, spacing: 12, runSpacing: 4, children: [
        Text('${v['patient']['name']}', style: Theme.of(context).textTheme.titleMedium),
        if (!m.stale && v['serverTime'] != null)
          Text(MaterialLocalizations.of(context).formatMediumDate(DateTime.parse(v['serverTime']).toLocal()), style: Theme.of(context).textTheme.bodySmall?.copyWith(color: muted)),
      ]),
      _next(context, m),
      if (v['block'] == null && modules['M5'] == true && app['startedAt'] != null)
        Panel(title: 'Uygulama', children: [
          if (app['due'] != null) Fact(app['due']['kind'] == 'DAILY' ? 'Günlük özet' : 'Haftalık özet', app['dueCompleted'] == true ? 'Kaydedildi' : 'Henüz kaydedilmedi'),
          if (app['stepCheckAvailable'] == true) FilledButton(onPressed: () => push(context, const StepCheckPage()), child: const Text('Haftalık plan kontrolü')),
          OutlinedButton(onPressed: () => push(context, const SelectedEventPage()), child: const Text('Doğal ani sıkışma olayı')),
        ]),
      for (final o in orders) OrderCard(Map<String, dynamic>.from(o)),
      if (v['block'] == null && modules['M8'] == true) const FinalPanel(),
      if (v['continuationOffer'] != null) const ContinuationPanel(),
      if (v['block'] == null && modules['M1'] == true)
        Panel(title: 'Bilgiler', children: [
          for (final n in [1, 2, 3, 4])
            if (modules['M$n'] == true) ListTile(contentPadding: EdgeInsets.zero, leading: Pictogram(moduleTints[n]!), title: Text(moduleTitles[n]!), trailing: Icon(chevron), onTap: () => push(context, ModulePage(n))),
        ]),
      OutlinedButton(onPressed: openHelp, child: const Text('Yardım')),
    ]);
  }

  Widget _next(BuildContext context, AppModel m) {
    final v = m.view, status = v['plan']['status'] as Map?;
    // Do not put artwork ahead of a safety notice or an outstanding clinical decision.
    Widget wait(String title, String text, [List<Widget> more = const []]) => Panel(
      title: title,
      cover: const ['AWAITING_ELIGIBILITY', 'WAITING_FIRST_REVIEW', 'NONE'].contains(v['nextAction']) ? Scene.morning : null,
      children: [Text(text), ...more],
    );
    Widget go(String title, String text, String button, Widget page) => Panel(
      title: title,
      next: true,
      cover: switch (v['nextAction']) {
        'M1' || 'M4' => Scene.coast,
        'M2_PREPARATION' || 'M3' || 'DAILY_SUMMARY' || 'WEEKLY_SUMMARY' => Scene.notebook,
        _ => null,
      },
      children: [Text(text), FilledButton(onPressed: () => push(context, page), child: Text(button))],
    );
    return switch (v['nextAction']) {
      'ACCEPT_PARTICIPATION' => Panel(title: 'Programa katılım', next: true, cover: Scene.coast, children: [
          const Text('Doktorunuz bu programı sizin için uygun gördü. Katılıp katılmamak sizin tercihinizdir.'),
          ActionButton('Katılmak istiyorum', () => m.run(Cmd.setPreference(choice: 'ACCEPT'))),
          ActionButton('Katılmak istemiyorum', () => m.run(Cmd.setPreference(choice: 'DECLINE')), primary: false),
        ]),
      'DECLINED' => wait('Tercihiniz kaydedildi', 'Programa katılmamayı seçtiniz. Sorularınız için Yardım bölümünü kullanabilirsiniz.'),
      'AWAITING_ELIGIBILITY' => wait('Doktorunuzun ilk değerlendirmesi bekleniyor', 'Değerlendirme tamamlandığında sonraki adım burada görünür.'),
      'SAFETY_HOLD' => wait('Göreviniz bekletiliyor', v['holdMessage'] ?? status?['text'] ?? 'Bildiriminiz kaydedildi. Doktorunuzun kararı bekleniyor.', const [Notice(Copy.notEmergency, color: stop)]),
      'PAUSED' => wait('Programa ara verildi', status?['text'] ?? 'Doktorunuzun değerlendirmesi bekleniyor.'),
      'CLOSURE_PENDING' => wait('Kapanış işlemleri tamamlanıyor', 'Doktorunuzun son kararı kaydedildi. Programınız henüz kapanmadı.'),
      'CLOSED' => v['closureCode'] == 'C6' && v['currentInstruction'] != null ? wait(Copy.closedTitle, Copy.closed('${v['currentInstruction']}'.replaceFirst(RegExp(r'\.\s*$'), ''))) : wait('Programınız sona erdi', v['currentInstruction'] ?? 'Doktorunuzun mesajını Planım bölümünde görebilirsiniz.'),
      'M1' => go(moduleTitles[1]!, 'Bilgileri inceleyin ve kısa bilgi kontrolünü tamamlayın.', 'Devam et', const ModulePage(1)),
      'M2_PREPARATION' => go(moduleTitles[2]!, 'Günlüğü başlatmadan önce hazırlığı tamamlayın.', 'Devam et', const ModulePage(2)),
      'BASELINE_DIARY' => DiaryEntryPanel(purpose: 'BASELINE', m: m),
      'BASELINE_DATA_REQUESTED' => Column(crossAxisAlignment: CrossAxisAlignment.stretch, spacing: 14, children: [
          if ((v['decisions'] as List).isNotEmpty) Notice('${v['decisions'][0]['patient_message']}', title: 'Doktorunuzun mesajı'),
          DiaryEntryPanel(purpose: 'BASELINE', m: m),
        ]),
      'WAITING_FIRST_REVIEW' => wait('Doktorunuzun incelemesi bekleniyor', Copy.submitted),
      'PLAN_TEACHBACK' => go('${v['plan']['teachback']?['title'] ?? moduleTitles[3]}', '${v['plan']['teachback']?['text'] ?? ''}', 'Kontrolü başlat', QuizPage(module: 3, ids: List<String>.from(v['teachbackItems']))),
      'M3' => go(moduleTitles[3]!, 'Planınızı inceleyin ve kısa anlama kontrolünü tamamlayın.', 'Devam et', const ModulePage(3)),
      'M4' => go(moduleTitles[4]!, 'Beceriyi öğrenin ve güvenli provayı tamamlayın.', 'Devam et', const ModulePage(4)),
      'WAITING' => wait(status?['title'] ?? 'Şu anda yapmanız gereken bir görev yok', status?['text'] ?? 'Sonraki adım açıldığında burada görünür.'),
      'START_APPLICATION' => Panel(title: 'Gerçek yaşamda uygulama', next: true, cover: Scene.morning, children: [const Text('Hazır olduğunuzda güncel planınızla uygulamaya başlayabilirsiniz.'), ActionButton('Uygulamaya başla', () => m.run(Cmd.startApplication()))]),
      'DAILY_SUMMARY' => go('Günlük uygulama özeti', Copy.summaryIntro, 'Özeti aç', const SummaryPage()),
      'WEEKLY_SUMMARY' => go('Haftalık uygulama özeti', Copy.summaryIntro, 'Özeti aç', const SummaryPage()),
      'FINAL_DIARY' => DiaryEntryPanel(purpose: 'FINAL', m: m),
      'NONE' => wait('Şu anda yapmanız gereken bir görev yok', 'Güncel planınız Planım bölümünde.'),
      // an unknown state is never guessed
      _ => wait('Güncel durumunuz gösterilemiyor', 'Uygulamayı güncelleyin veya Yardım bölümünden teknik destek isteyin.'),
    };
  }
}
