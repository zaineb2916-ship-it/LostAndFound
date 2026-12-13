import {json,fail,body,getUser} from "./_utils.js";

export async function onRequestPost({request,env}) {
  const user = await getUser(request,env);
  if (!user) return fail("يرجى تسجيل الدخول أولاً.",401);

  const d = await body(request);
  const itemId = Number(d?.item_id);
  if (!Number.isInteger(itemId) || itemId < 1) return fail("البلاغ المحدد غير صالح.");

  const item = await env.DB.prepare(
    "SELECT id,user_id,status,is_sensitive FROM Items WHERE id=?"
  ).bind(itemId).first();

  if (!item || item.status !== "available") return fail("هذا الغرض غير متاح حالياً.",404);
  if (item.user_id === user.id) return fail("لا يمكنك إرسال طلب استرجاع على بلاغك الخاص.");

  const prior = await env.DB.prepare(
    "SELECT id FROM Claims WHERE item_id=? AND user_id=? AND status='pending'"
  ).bind(itemId,user.id).first();
  if (prior) return fail("لديك طلب قيد المراجعة لهذا البلاغ.",409);

  const claimantDescription = typeof d.claimant_description === "string"
    ? d.claimant_description.trim().slice(0,2000)
    : "";
  if (item.is_sensitive && claimantDescription.length < 20) {
    return fail("للمطالبة بغرض ثمين، اكتبي وصفاً مستقلاً وتفصيلياً لا يقل عن 20 حرفاً.");
  }

  const message = typeof d.message === "string" ? d.message.trim().slice(0,1000) : null;
  const r = await env.DB.prepare(
    "INSERT INTO Claims (item_id,user_id,message,claimant_description) VALUES (?,?,?,?)"
  ).bind(itemId,user.id,message,claimantDescription || null).run();

  return json({ok:true,id:r.meta.last_row_id},201);
}

export async function onRequestPatch({request,env}) {
  const user = await getUser(request,env);
  if (!user) return fail("يرجى تسجيل الدخول أولاً.",401);

  const d = await body(request);
  const id = Number(d?.claim_id);
  if (!Number.isInteger(id) || !["accepted","rejected"].includes(d.status)) {
    return fail("بيانات تحديث الطلب غير صحيحة.");
  }

  const claim = await env.DB.prepare(
    "SELECT c.id,c.status,c.claimant_description,i.user_id AS owner_id,i.id AS item_id,i.is_sensitive,i.private_description " +
    "FROM Claims c JOIN Items i ON i.id=c.item_id WHERE c.id=?"
  ).bind(id).first();

  if (!claim || claim.owner_id !== user.id) return fail("لا تملك صلاحية تعديل هذا الطلب.",403);
  if (claim.status !== "pending") return fail("تمت معالجة هذا الطلب مسبقاً.",409);

  if (d.status === "accepted" && claim.is_sensitive) {
    if (!claim.private_description || claim.private_description.trim().length < 10) {
      return fail("لا يمكن قبول المطالبة قبل تسجيل الوصف السري للغرض في البلاغ.");
    }
    if (!claim.claimant_description || claim.claimant_description.trim().length < 20) {
      return fail("لا يمكن قبول المطالبة بغرض ثمين دون وصف مستقل وكافٍ من صاحب المطالبة.");
    }
    if (d.owner_confirmed !== true) {
      return fail("يجب تأكيد مراجعة الوصفين يدوياً قبل قبول المطالبة.");
    }
  }

  await env.DB.prepare("UPDATE Claims SET status=? WHERE id=?").bind(d.status,id).run();

  if (d.status === "accepted") {
    await env.DB.prepare("UPDATE Items SET status='returned' WHERE id=?").bind(claim.item_id).run();
  }

  return json({ok:true});
}
