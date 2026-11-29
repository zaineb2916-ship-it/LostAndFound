import {json,fail,body,getUser} from "./_utils.js";

export async function onRequestGet({env}) {
  const {results=[]} = await env.DB.prepare(
    "SELECT i.id,i.title,CASE WHEN i.is_sensitive=1 THEN 'تفاصيل الغرض متاحة بعد التحقق من المطالبة.' ELSE i.description END AS description,i.location,i.item_type," +
    "CASE WHEN i.is_sensitive=1 THEN NULL ELSE i.image_url END AS image_url," +
    "i.is_sensitive,i.status,i.created_at,c.name AS category_name,u.name AS owner_name " +
    "FROM Items i LEFT JOIN Categories c ON c.id=i.category_id " +
    "LEFT JOIN Users u ON u.id=i.user_id " +
    "WHERE i.status='available' ORDER BY i.created_at DESC LIMIT 100"
  ).all();
  return json({items:results});
}

export async function onRequestPost({request,env}) {
  const user = await getUser(request,env);
  if (!user) return fail("يرجى تسجيل الدخول أولاً.",401);

  const d = await body(request);
  if (!d || typeof d.title !== "string" || !["lost","found"].includes(d.item_type)) {
    return fail("بيانات البلاغ غير مكتملة.");
  }

  const title = d.title.trim();
  if (title.length < 3 || title.length > 150) {
    return fail("عنوان البلاغ يجب أن يكون بين 3 و150 حرفاً.");
  }

  const isSensitive = d.is_sensitive === true || d.is_sensitive === 1 || d.is_sensitive === "1";
  const description = typeof d.description === "string" ? d.description.trim().slice(0,2000) : null;
  const privateDescription = typeof d.private_description === "string"
    ? d.private_description.trim().slice(0,2000)
    : null;
  const location = typeof d.location === "string" ? d.location.trim().slice(0,250) : null;

  if (isSensitive && (!privateDescription || privateDescription.length < 10)) {
    return fail("للأغراض الثمينة، أضيفي وصفاً سرياً تفصيلياً لا يقل عن 10 أحرف.");
  }

  let image = null;
  if (typeof d.image_url === "string" && d.image_url.trim()) {
    if (isSensitive) {
      return fail("لا ترفعي صورة لغرض ثمين حالياً؛ خدمة الصور الحالية تستخدم روابط عامة. سنفعّل الصور الخاصة بعد إعداد التخزين المحمي.");
    }
    try {
      const u = new URL(d.image_url);
      if (!["http:","https:"].includes(u.protocol)) throw 0;
      image = u.href.slice(0,1000);
    } catch {
      return fail("رابط الصورة غير صالح.");
    }
  }

  let category = null;
  if (d.category_id) {
    category = Number(d.category_id);
    if (!Number.isInteger(category) || !(await env.DB.prepare("SELECT id FROM Categories WHERE id=?").bind(category).first())) {
      return fail("التصنيف المحدد غير موجود.");
    }
  }

  const r = await env.DB.prepare(
    "INSERT INTO Items (user_id,category_id,title,description,location,item_type,image_url,is_sensitive,private_description) VALUES (?,?,?,?,?,?,?,?,?)"
  ).bind(
    user.id,category,title,description,location,d.item_type,image,
    isSensitive ? 1 : 0,
    isSensitive ? privateDescription : null
  ).run();

  return json({ok:true,id:r.meta.last_row_id},201);
}
