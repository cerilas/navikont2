/// Verbatim source texts. The number is the row in "Kaynak Ekran Metinleri". Do not reword.
abstract final class Copy {
  static const diaryMinimum = 'En az 24 saatlik kayıt süresini tamamladınız. Günlüğünüzü şimdi gönderebilir veya 72 saate devam edebilirsiniz.';
  static const diaryTarget = '72 saatlik hedef kayıt süresini tamamladınız. Günlüğünüzü gözden geçirip gönderebilirsiniz.';
  static const submitConfirm = 'Günlüğünüz doktorunuzun incelemesine gönderilecek. Bazı bilgiler eksik veya ölçülememiş olabilir; hatırlamadığınız bilgiyi tahmin etmeniz gerekmez. Doktorunuz açıklama, ek kayıt süresi veya yeni bir günlük isteyebilir. Göndermek istiyor musunuz?'; // 555
  static const submitted = 'Günlüğünüz doktorunuzun incelemesine gönderildi. Doktorunuz gerekirse sizden ek bilgi isteyebilir. Başlangıç planınız onaylandığında uygulamada görebileceksiniz.';
  static const submitFailed = 'Günlüğünüz henüz gönderilemedi. Lütfen yeniden deneyin.';
  static const summaryBoundary = 'Bu özet kayıt bilgilerinizi gösterir. Klinik değerlendirmeyi doktorunuz yapar.';
  static const reminder = 'Günlük kayıtlarınızı gözden geçirmek için günde bir kez hatırlatma almak ister misiniz? İsterseniz size uygun bir saat seçin.\n\nBu hatırlatma yalnız kayıtlarınızı gözden geçirmeniz içindir; tuvalete gitme, işemeyi erteleme veya içtiğiniz sıvı miktarını değiştirme talimatı vermez.\n\nHatırlatmayı daha sonra kapatabilir veya saatini değiştirebilirsiniz. Hatırlatma istemiyorsanız günlük tutmaya devam edebilirsiniz.'; // 543
  static const step1 = 'Bu haftaki işeme aralığını kendinizi zorlamadan uygulayabildiniz mi?'; // 598
  static const step2 = 'Bu hafta sıkışma veya idrar kaçırmanız belirgin biçimde arttı mı?';
  static const step3 = 'Bu hafta yeni ağrı, idrar yapmada güçlük veya sizi kaygılandıran başka bir belirti oldu mu?';
  static const eventIntro = 'Doğal bir ani sıkışma olayı yaşadıysanız, olay geçtikten sonra ve sizin için güvenli bir zamanda kısa bir kayıt oluşturabilirsiniz. Her olayı kaydetmeniz gerekmez; daha sonra kaydedebilir veya bu kaydı atlayabilirsiniz.\n\nBu kayıt bir başarı testi değildir. Uygulayabildiklerinizi ve zorlandığınız noktaları belirtin; hatırlamadığınız bilgileri tahmin etmeyin.'; // 1187
  static const summaryIntro = 'Uygulama özeti, tam bir mesane günlüğü değildir. Doktorunuzun belirlediği uygulama döneminde güncel planınızı genel olarak nasıl uygulayabildiğinizi, doğal ani sıkışma yaşayıp yaşamadığınızı ve zorlandığınız durumları kısaca kaydedebilirsiniz. Her alanı doldurmanız veya her olayı kaydetmeniz gerekmez.'; // 1310
  static const difficulties = ['Beceriyi uygulamayı unuttum.', 'Ani sıkışma çok hızlı başladı.', 'Güvenli bir yerde değildim.', 'İş veya sosyal ortam uygun değildi.', 'Tuvalete erişimim sınırlıydı.', 'Hareket etmekte zorlandım.', 'Planı anlayamadım.', 'Yeni bir sağlık belirtisi yaşadım.', 'Teknik sorun yaşadım.', 'Başka bir neden vardı.', 'Hatırlamıyorum.', 'Belirtmek istemiyorum.']; // 1212
  static const stored = 'Kaydınız bu cihazda saklandı ancak henüz Navikont’a iletilmedi. Güvenli olduğunuzda yeniden deneyebilirsiniz. Bu durum doktorunuzun kaydı gördüğü anlamına gelmez.'; // 1336
  static const received = 'Kaydınız Navikont’a kaydedildi. Bu, doktorunuzun kaydı değerlendirdiği anlamına gelmez.'; // 1341
  static const clinicalHelp = 'Planınız, başlangıç işeme aralığınız, başlangıç veya doktor değerlendirme tarihiniz, başka bir sağlık talimatıyla çelişki, uygulama güçlüğü veya tedavinizle ilgili acil olmayan sorularınız için “Plan veya tedavi sorusu” seçeneğini kullanın.\n\nYeni ya da kaygı verici bir belirtiniz varsa beceri dizisini durdurun ve “Yeni güvenlik belirtisi” seçeneğini kullanın.\n\nNavikont belirtilerinizin nedenini belirlemez, sorunuzu klinik olarak yorumlamaz ve planınızı değiştirmez. Plan kararını doktorunuz verir.\n\nAcil yardım gerektiğini düşünüyorsanız uygulama içinden yanıt beklemeyin.'; // 1269
  static const technicalHelp = 'Teknik destek; uygulamaya giriş, ekranın veya içeriğin açılmaması, ses, altyazı, yazı görüntüleme, bildirim, kayıt ve senkronizasyon sorunları içindir.\n\nTeknik destek planınızı, belirtilerinizi veya tedavinizi yorumlayamaz ve değiştiremez. Planınız veya belirtilerinizle ilgili sorular için Klinik yardım yolunu kullanın.'; // 1284
  static const safety = 'Beceri dizisini durdurun. Aşağıdaki durumlardan biri varsa gecikmeden klinik yardım yolunu kullanın:\n\n• İdrarda görünür kan\n• Yeni belirgin ağrı veya yanma\n• Ateşle birlikte idrar yollarıyla ilgili belirti\n• İdrar yapamama\n• Mesaneyi boşaltmada yeni ve belirgin güçlük\n• Ani olağan dışı kötüleşme\n• Yeni nörolojik (sinir sistemiyle ilgili) belirti\n• Başka kaygı verici yeni bir durum\n\nBu liste tanı koymaz ve bütün olası durumların eksiksiz listesi değildir.\n\nDurumunuzun acil olduğunu düşünüyorsanız uygulama yanıtını beklemeyin. Bulunduğunuz yerdeki yerel acil sağlık hizmetine başvurun.'; // 1289
  static const notEmergency = 'Bu kanal acil yardım için değildir. Durumunuzun acil olduğunu düşünüyorsanız uygulama yanıtını beklemeyin.'; // 1306
  static const closedTitle = 'Aktif Navikont Core programınız kapandı'; // 3291
  static String closed(String instruction) => 'Core kapsamındaki aktif görevleriniz ve tedaviye bağlı hatırlatıcılarınız sona erdi. Doktorunuzun bundan sonrası için geçerli talimatı: $instruction. Kayıtlarınıza ve size açık tutulan yardım yollarına erişmeye devam edebilirsiniz.'; // 3293
}

const skillNames = {'PFM_CONTRACTION': 'Pelvik taban kasılması', 'ADJ_SIT': 'Sabit yüzeye oturma', 'ADJ_TOES': 'Ayak parmaklarını kıvırma', 'ADJ_HEEL': 'Oturarak topuğu bastırma', 'ADJ_CROSS': 'Oturarak bacak çaprazlama'};
const eventNames = {'VOID': 'İşedim', 'FLUID': 'Sıvı içtim', 'LEAK': 'İdrar kaçırdım', 'SLEEP_START': 'Ana uykuya başlıyorum', 'SLEEP_END': 'Ana uykum bitti'};
const answers3 = {'YES': 'Evet', 'NO': 'Hayır', 'UNSURE': 'Emin değilim'};
const answers4 = {'YES': 'Evet', 'PARTLY': 'Kısmen', 'NO': 'Hayır', 'UNSURE': 'Emin değilim'};
const skillUse = {'USED': 'Kullandım', 'COULD_NOT_USE': 'Kullanamadım', 'DID_NOT_USE': 'Kullanmadım', 'UNSURE': 'Emin değilim'};
const components = {'PFM': 'Pelvik taban', 'FLUID': 'Sıvı', 'CAFFEINE': 'Kafein'};
const diaryNames = {'BASELINE': 'Başlangıç günlüğü', 'FINAL': 'Son günlük', 'DEMO': 'Deneme günlüğü'};

const _months = ['Oca', 'Şub', 'Mar', 'Nis', 'May', 'Haz', 'Tem', 'Ağu', 'Eyl', 'Eki', 'Kas', 'Ara'];
String two(int n) => n.toString().padLeft(2, '0');
String dateText(Object? iso) {
  if (iso == null) return 'Belirtilmedi';
  final d = DateTime.parse('$iso').toLocal();
  return '${d.day} ${_months[d.month - 1]} ${d.year} ${two(d.hour)}:${two(d.minute)}';
}

String durationText(int ms) => '${ms ~/ 3600000} saat ${ms ~/ 60000 % 60} dakika';
