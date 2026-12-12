'use strict';
// Arabic for the messages shopManager returns about custom roles (create / edit / colour / members / extend).
// shopManager keeps returning English; the commands pass the text through localize(lang, text) at the end.
// A message without an entry here is shown as it is (English), so nothing can ever break.

const WHAT = {
  'update the role': 'تعديل الرتبة', 'rename the role': 'تغيير اسم الرتبة', 'change the icon': 'تغيير الأيقونة',
  'change the colour': 'تغيير اللون', 'create the role': 'إنشاء الرتبة',
};
const DONE = { name: 'الاسم', icon: 'الأيقونة', colour: 'اللون', color: 'اللون', colours: 'الألوان' };
const doneAr = (list) => String(list).split(/,\s*|\s+and\s+/).map(w => DONE[w.trim()] || w.trim()).join(' و');

const TABLE = [
  [/^You need (\d+) coins\. You have (\d+)\.$/, (m) => `تحتاج ${m[1]} عملة، ولديك ${m[2]}.`],
  [/^Guild not found$/, () => 'لم يتم العثور على السيرفر.'],
  [/^Failed to create role\. Coins refunded\.$/, () => 'تعذّر إنشاء الرتبة. تم إرجاع العملات.'],
  [/^Database error\. Coins refunded\.$/, () => 'خطأ في قاعدة البيانات. تم إرجاع العملات.'],
  [/^Could not assign the role to you\. Coins refunded\.$/, () => 'تعذّر إعطاؤك الرتبة. تم إرجاع العملات.'],
  [/^Role (.+) created!$/, (m) => `تم إنشاء الرتبة ${m[1]}!`],
  [/^You do not own this role\.$/, () => 'أنت لا تملك هذه الرتبة.'],
  [/^Role not found\. It may have been deleted\.$/, () => 'لم يتم العثور على الرتبة، ربما حُذفت.'],
  [/^Role not found\.$/, () => 'لم يتم العثور على الرتبة.'],
  [/^User not found in this server\.$/, () => 'هذا العضو ليس في السيرفر.'],
  [/^Role already has maximum 10 members \(excluding owner\)\.$/, () => 'الرتبة وصلت للحد الأقصى: 10 أعضاء (بدون المالك).'],
  [/^User already has this role\.$/, () => 'هذا العضو لديه الرتبة بالفعل.'],
  [/^You need (\d+) coins to add a member\.$/, (m) => `تحتاج ${m[1]} عملة لإضافة عضو.`],
  [/^Could not add that user to the role \(check my role permissions\)\. You were not charged\.$/, () => 'تعذّرت إضافة العضو للرتبة (تحقق من صلاحيات رتبة البوت). لم يُخصم منك شيء.'],
  [/^Added (.+) to role\.$/, (m) => `تمت إضافة ${m[1]} إلى الرتبة.`],
  [/^You cannot remove yourself from your own role\.$/, () => 'لا يمكنك إزالة نفسك من رتبتك.'],
  [/^User does not have this role\.$/, () => 'هذا العضو ليس لديه الرتبة.'],
  [/^Removed (.+) from role\.$/, (m) => `تمت إزالة ${m[1]} من الرتبة.`],
  [/^❌ I could not (.+?): my bot role must be ABOVE your role in Server Settings → Roles, and needs Manage Roles\.(.*)$/s, (m) => `❌ لم أستطع ${WHAT[m[1]] || m[1]}: يجب أن تكون رتبة البوت **فوق** رتبتك في إعدادات السيرفر ← الرتب، ومعها صلاحية إدارة الرتب.${tail(m[2])}`],
  [/^❌ I could not (.+?): this server is missing the boost perk for that \(role icons and gradient colours need boost level 2\)\.(.*)$/s, (m) => `❌ لم أستطع ${WHAT[m[1]] || m[1]}: السيرفر يحتاج مستوى البوست 2 لأيقونات الرتب والألوان المتدرجة.${tail(m[2])}`],
  [/^❌ Discord refused that value\. Check the colour \(#RRGGBB\) or the icon link, then try again\.(.*)$/s, (m) => `❌ رفض ديسكورد هذه القيمة. تحقق من اللون (#RRGGBB) أو رابط الأيقونة ثم حاول مرة أخرى.${tail(m[1])}`],
  [/^❌ I could not (.+?)\. Please try again in a minute\.(.*)$/s, (m) => `❌ لم أستطع ${WHAT[m[1]] || m[1]}. حاول مرة أخرى بعد دقيقة.${tail(m[2])}`],
  [/^❌ Colours must look like `#FF8A1F`\.$/, () => '❌ يجب أن تكون الألوان بهذا الشكل `#FF8A1F`.'],
  [/^❌ Gradient and Holographic role colours need the server to be at \*\*boost level 2\*\*.*$/s, () => '❌ الألوان المتدرجة والهولوغرافيك تحتاج أن يكون السيرفر في **مستوى البوست 2**. اللون الواحد يعمل دائمًا.'],
  [/^✅ <@&(\d+)> is now \*\*(.+)\*\*\.$/, (m) => `✅ أصبحت <@&${m[1]}> الآن **${styleAr(m[2])}**.`],
  [/^Invalid color format\. Use #RRGGBB\.$/, () => 'لون غير صحيح. استخدم الصيغة #RRGGBB.'],
  [/^❌ Two colours \(a gradient\) need server boost level 2\. Enter one colour for a solid role\.(.*)$/s, (m) => `❌ اللونان (التدرّج) يحتاجان مستوى البوست 2. اكتب لونًا واحدًا لرتبة بلون واحد.${tail(m[1])}`],
  [/^✅ Role updated \((.+)\)\.(\n-# Tip: .*)?$/s, (m) => `✅ تم تعديل الرتبة (${doneAr(m[1])}).${m[2] ? '\n-# نصيحة: استخدم **/rolecolor** للتبديل بين اللون الواحد والمتدرج والهولوغرافيك.' : ''}`],
  [/^Nothing to change — all fields were empty\.$/, () => 'لا يوجد ما يتغير — كل الخانات فارغة.'],
  [/^You need (\d+) coins to extend\.$/, (m) => `تحتاج ${m[1]} عملة للتمديد.`],
  [/^Your role was just extended already\. You were not charged again\.$/, () => 'تم تمديد رتبتك للتو. لم يُخصم منك مرة أخرى.'],
  [/^Database error\. You were not charged\.$/, () => 'خطأ في قاعدة البيانات. لم يُخصم منك شيء.'],
  [/^Role extended for 30 days\.$/, () => 'تم تمديد الرتبة 30 يومًا.'],
];

function tail(t) {
  const m = /\(Your (.+) did change\.\)/.exec(t || '');
  return m ? ` (تم تغيير ${doneAr(m[1])} بالفعل.)` : (t || '');
}
function styleAr(desc) {
  return String(desc).replace(/^Holographic/, 'هولوغرافيك').replace(/^Gradient/, 'متدرج').replace(/^Solid/, 'لون واحد');
}

/** English shopManager text → the member's language. */
function localize(lang, text) {
  if (lang !== 'ar' || typeof text !== 'string') return text;
  for (const [re, fn] of TABLE) { const m = re.exec(text); if (m) return fn(m); }
  return text;
}

module.exports = { localize, styleAr };
