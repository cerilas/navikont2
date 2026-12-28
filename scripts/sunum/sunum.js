const el = id => document.getElementById(id)
const date = (value, opts) => new Date(value).toLocaleString('tr-TR', { timeZone: 'Europe/Istanbul', ...opts })
const short = value => date(value, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })
const names = { 6:'İlk günlük', 9:'İlk plan', 10:'Plan eğitimi', 22:'Uygulama', 29:'Basamak', 36:'Haftalık özet', 64:'Orta kontrol', 76:'Son atama', 82:'Son günlük', 85:'Gönderim', 87:'Son karar', 90:'Kapanış' }
const steps = {
  NEW: ['Yönetim', 'Örnek hastayı kaydet', 'Yönetim panelinde Hasta ekle ile bir giriş kartı oluştur. Simülatörde kartı etkinleştir. Ardından doktor panelinde Hastalar → Nokta 0’ı başlat.'],
  AWAITING_ELIGIBILITY: ['Doktor', 'İlk değerlendirmeyi tamamla', 'Hasta dosyasında kimlik, bulgular ve güvenlik maddelerini değerlendir. Kararını imzala ve kaydet.'],
  ACCEPT_PARTICIPATION: ['Hasta', 'Katılım tercihini göster', 'Uygulamada “Katılmak istiyorum” ile eğitimi başlat. Programı kabul etmek ile giriş kartı almak ayrı işlemlerdir.'],
  DECLINED: ['Hasta', 'Hasta katılmamayı seçti', 'Yeni bir akış göstermek için başka bir örnek hasta seç veya provayı sıfırla.'],
  M1: ['Hasta', 'M1 · İlk eğitim', 'Eğitimden bir bölüm göster. İstersen ana sayfaya dönüp bu modülün kalan eğitim ve soru kayıtlarını örnek verilerle doldur.'],
  M2_PREPARATION: ['Hasta', 'M2 · Günlüğe hazırlık', 'Kayıt türlerini ve bilgi kontrolünü göster. Hazırlık bitince 6. güne geçip uygulamadan günlüğü başlat.'],
  BASELINE_DIARY: ['Hasta', 'Başlangıç günlüğü', 'Örnek takvimde 6. güne geç ve mobilde “Günlüğü başlat”ı seç.'],
  BASELINE_DATA_REQUESTED: ['Hasta', 'Ek kayıt istendi', 'Doktor mesajını incele ve uygulamadan istenen kaydı başlat.'],
  WAITING_FIRST_REVIEW: ['Doktor', 'Check-in 1 · İlk plan', 'Kontroller → İlk plan → İncelemeyi başlat. Örnek planı önizle ve yayımla. Geçerlilik ve orta kontrol tarihlerini program saatine göre seç.'],
  M3: ['Hasta', 'M3 · Kişisel plan', 'Planım ekranından doktor mesajını, güncel aralığı ve sonraki kontrolü göster. Ardından anlama kontrolünü tamamla.'],
  M4: ['Hasta', 'M4 · Güvenli prova', 'Beceri eğitimini göster. Örnek eğitim kayıtlarını kullansan bile 13 adımlık güvenli provayı uygulamada tamamlayıp kaydet.'],
  WAITING: ['Doktor', 'Planın koşullarını kontrol et', 'Geçerlilik başlangıcını ve plan türünü kontrol et. Gerekiyorsa program saatini ilerlet.'],
  PLAN_TEACHBACK: ['Hasta', 'Yeni planı incele', 'Güncellenen plan için uygulamadaki anlama kontrolünü tamamla.'],
  START_APPLICATION: ['Hasta', 'M5 · Uygulamaya başla', 'Örnek takvim için önce 22. güne geç. Ardından mobilde “Uygulamaya başla”yı seç. Günlük özetler bu tarihten itibaren başlar.'],
  DAILY_SUMMARY: ['Hasta', 'Günlük özeti göster', 'Özeti uygulamada kaydet veya aşağıdan bir örnek ekle. 14 günlük dönem, gerçek uygulama başlangıcına bağlıdır.'],
  WEEKLY_SUMMARY: ['Hasta', 'Haftalık özeti göster', 'Özeti kaydet. Plan kontrolü ve doktorun orta değerlendirmesi haftalık özetten bağımsızdır.'],
  NONE: ['Hasta', 'Uygulama takibi', 'Planım ekranını göster. Haftalık özet için uygulamanın 15. gününe, orta değerlendirme için sonraki kontrole geç.'],
  MIDPOINT: ['Doktor', 'Check-in 2 · Orta kontrol', 'Doktor panelini yenile. Kontroller → Orta kontrol üzerinden özetleri incele ve kararını önizleyip yayımla.'],
  SUPPORT: ['Doktor', 'M7 · Ek destek ve son atama', 'İsteğe bağlı gözlem desteğini ata. Hastanın kaydını göster. Örnek 76. günde “Son değerlendirmeyi başlat” ile 87. güne son kontrol planla.'],
  FINAL_DIARY: ['Hasta', 'M8 · Son günlük', 'Örnek takvimde 82. güne geç ve ayrı son günlüğü uygulamadan başlat. Başlangıç kayıtları korunur.'],
  FINAL_REVIEW: ['Doktor', 'Check-in 3 · Son kontrol', 'Kontroller’den son değerlendirmeyi aç. İki günlüğü incele, kapanış sonrası talimatı yaz ve nihai kararı yayımla.'],
  SAFETY_HOLD: ['Doktor', 'Güvenlik bekletmesi', 'Hasta dosyasındaki açık güvenlik bildirimini değerlendir. Saat ilerletmek bekletmeyi kaldırmaz.'],
  PAUSED: ['Doktor', 'Programa ara verildi', 'Hasta dosyasındaki açık konuları ve bekleyen kararları incele.'],
  CLOSURE_PENDING: ['Doktor', 'Kapanışı tamamla', 'Açık desteklerin sonucunu belirt. Örnek takvimde 90. günde doktor panelinden “Programı kapat”ı seç.'],
  CLOSED: ['Yönetim', 'Program kapandı', 'Hasta uygulamasında son talimatı ve yönetim panelinde Denetim kaydını göster. Yeni bir prova için “Baştan başla”yı kullan.'],
}
let state, busy = false, polling = false, online = false
const reset = el('confirm')
function render(s) {
  el('task').dataset.revision = s.revision
  const c = s.current
  const action = c?.action ?? 'NEW'
  let step = action
  if (action === 'NONE') {
    if (c.finalSubmitted) step = 'FINAL_REVIEW'
    else if (c.midpoint === 'COMPLETED') step = 'SUPPORT'
    else if (['READY','IN_REVIEW'].includes(c.midpoint)) step = 'MIDPOINT'
  }
  const [role, task, hint] = steps[step] ?? ['Hasta', 'Uygulamayı yenile', 'Güncel görev için mobil ana sayfaya dön.']
  el('role').textContent = role
  el('task').textContent = task
  el('help').textContent = c?.diary && c.diary.canFill
    ? 'Bir olayı mobilden kaydet. Aşağıdaki kısayol açık günlüğü en az 72 saate getirir ve örnek olaylar ekler. Gönderim sana kalır.'
    : c?.diary && !['SAFETY_HOLD','PAUSED','CLOSURE_PENDING'].includes(action)
      ? 'Mobilde günlüğü yeniden aç. Kayıtları gözden geçir ve “Günlüğü tamamla ve gönder”i onayla.'
      : hint
  el('day').textContent = `Gün ${s.day}`
  el('date').textContent = date(s.now, { day:'numeric', month:'long', year:'numeric', weekday:'long' })
  el('time').textContent = date(s.now, { hour:'2-digit', minute:'2-digit' }) + ' · İstanbul'
  el('due').textContent = c?.next ? `${c.kind === 'CHECKIN_3' ? 'Son kontrol' : 'Kontrol'} · ${short(c.next)}` : 'İleride planlanmış kontrol yok.'
  el('patient').textContent = c ? `İzlenen dosya: ${c.patient}` : 'Hızlı başlangıç: hasta.b · test-code'
  const info = []
  if (c?.diary) info.push(`${c.diary.hours} saat · ${c.diary.count} kayıt`)
  if (c?.appDay) info.push(`Uygulama günü ${c.appDay} · ${c.summaryCount} özet`)
  if (action === 'WAITING_FIRST_REVIEW' && s.day < 64) info.push(`64. gün: ${short(Date.parse(s.now) + (64-s.day)*86400000)}`)
  if (step === 'SUPPORT' && s.day < 87) info.push(`87. gün: ${short(Date.parse(s.now) + (87-s.day)*86400000)}`)
  el('context').textContent = info.join('  /  ')
  el('lesson').hidden = !c?.lesson
  el('lesson').textContent = `M${c?.lesson} için örnek eğitim kaydı ekle`
  el('diary').hidden = !c?.diary?.canFill
  el('summary').hidden = !c?.summary
  el('codeBox').hidden = !s.code
  el('code').textContent = s.code ?? ''
  if (!el('days').children.length) {
    for (const n of s.milestones) {
      const b = document.createElement('button')
      b.dataset.action = `day-${n}`
      b.textContent = `${n}. gün`
      const label = document.createElement('small')
      label.textContent = names[n]
      b.append(label)
      el('days').append(b)
    }
  }
  for (const b of el('days').children) {
    const n = Number(b.dataset.action.slice(4))
    b.title = short(Date.parse(s.now) + (n-s.day)*86400000)
    if (n === s.day) b.setAttribute('aria-current','date')
    else b.removeAttribute('aria-current')
  }
  controls()
}
function controls() {
  el('connection').textContent = !online ? 'Bağlantı yok' : busy ? 'İşleniyor…' : 'Yerel prova'
  el('connection').classList.toggle('error', !online)
  el('reset').disabled = busy || !online
  document.querySelectorAll('[data-action]').forEach(b => {
    const a = b.dataset.action
    b.disabled = busy || !online || (a === 'next' && !state.current?.next) || (a.startsWith('day-') && Number(a.slice(4)) <= state.day)
  })
}
function notice(text, error = false) {
  el('message').classList.toggle('error', error)
  el('message').textContent = text
}
async function request(action) {
  const r = await fetch(`/sunum/${action}`, {
    method: action === 'state' ? 'GET' : 'POST',
    headers: { 'X-Navikont':'sunum', 'If-Match':state?.revision ?? '' },
    signal: AbortSignal.timeout(15000),
  })
  const body = await r.json()
  if (!r.ok) throw new Error(body.error)
  return body
}
async function poll() {
  if (busy || polling) return
  polling = true
  const before = state
  try {
    const s = await request('state')
    if (busy || before !== state) return
    if (!online || s.revision !== state?.revision) notice('')
    online = true
    state = s
    render(s)
  } catch {
    if (busy || before !== state) return
    online = false
    controls()
    el('codeBox').hidden = true
    notice('Sunum sunucusuna ulaşılamadı. Bağlantı yeniden denenecek.', true)
  } finally { polling = false }
}
async function run(action) {
  if (busy || !online) return
  busy = true
  controls()
  notice('')
  try {
    state = await request(action)
    render(state)
    notice(action === 'reset' ? 'Yeni prova hazır. Panel sekmelerini yenile ve yeniden giriş yap.' :
      action === 'diary' ? '21 örnek eklendi. Gönderimi hasta uygulamasından yap.' :
      ['summary','lesson'].includes(action) ? 'Örnek kayıt eklendi. Mobil ana sayfaya dön.' :
      `Program saati ${state.day}. güne ilerledi. Açık paneli yenile.`)
  } catch (e) {
    try { state = await request('state'); render(state) } catch { online = false }
    notice(e.message || 'İşlem tamamlanamadı.', true)
  }
  finally { busy = false; controls() }
}
document.addEventListener('click', e => {
  const b = e.target.closest('[data-action]')
  if (b && !b.disabled) run(b.dataset.action)
})
el('reset').onclick = () => { reset.returnValue = ''; reset.showModal() }
reset.onclose = () => { if (reset.returnValue === 'reset') run('reset') }
window.addEventListener('focus', poll)
poll()
setInterval(poll, 2500)
