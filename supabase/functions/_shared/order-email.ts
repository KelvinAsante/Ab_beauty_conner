import type { SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2.57.0";

function escapeHtml(value: unknown) {
  return String(value ?? "").replace(/[&<>"']/g, (character) => {
    const entities: Record<string, string> = {
      "&": "&amp;",
      "<": "&lt;",
      ">": "&gt;",
      '"': "&quot;",
      "'": "&#39;",
    };
    return entities[character];
  });
}

function money(value: unknown) {
  return `GHS ${Number(value || 0).toFixed(2)}`;
}

export async function sendOrderNotification(
  admin: SupabaseClient,
  orderId: string,
) {
  const apiKey = Deno.env.get("RESEND_API_KEY");
  const from = Deno.env.get("ORDER_EMAIL_FROM");
  if (!apiKey || !from) {
    console.warn("Order email skipped: RESEND_API_KEY or ORDER_EMAIL_FROM is not configured.");
    return;
  }

  const [{ data: settings, error: settingsError }, { data: order, error: orderError }] =
    await Promise.all([
      admin
        .from("store_settings")
        .select("store_name,order_notification_email")
        .eq("id", true)
        .single(),
      admin
        .from("orders")
        .select(
          "id,order_number,total_amount,subtotal,delivery_fee,created_at,shipping_full_name,shipping_phone,shipping_address,shipping_city,shipping_region,order_items(product_name,product_price,quantity,subtotal)",
        )
        .eq("id", orderId)
        .single(),
    ]);
  if (settingsError) throw settingsError;
  if (orderError) throw orderError;
  const recipient = settings.order_notification_email?.trim();
  if (!recipient) {
    console.warn("Order email skipped: set an Order notification email in Admin settings.");
    return;
  }

  const items = (order.order_items || []) as Array<{
    product_name: string;
    product_price: number;
    quantity: number;
    subtotal: number;
  }>;
  const rows = items
    .map(
      (item) =>
        `<tr><td style="padding:8px;border-bottom:1px solid #e8e8e8">${escapeHtml(item.product_name)} × ${Number(item.quantity)}</td><td style="padding:8px;text-align:right;border-bottom:1px solid #e8e8e8">${money(item.subtotal)}</td></tr>`,
    )
    .join("");
  const orderNumber = escapeHtml(order.order_number);
  const storeName = escapeHtml(settings.store_name || "AB Beauty Conner");
  const customerName = escapeHtml(order.shipping_full_name);
  const address = escapeHtml(
    [order.shipping_address, order.shipping_city, order.shipping_region]
      .filter(Boolean)
      .join(", "),
  );
  const textItems = items
    .map((item) => `${item.product_name} x ${item.quantity} - ${money(item.subtotal)}`)
    .join("\n");
  const response = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
    },
    signal: AbortSignal.timeout(8000),
    body: JSON.stringify({
      from,
      to: [recipient],
      subject: `New order ${orderNumber} · awaiting payment`,
      text: `${storeName} received a new order (awaiting payment).\n\nOrder: ${order.order_number}\nCustomer: ${order.shipping_full_name}\nPhone: ${order.shipping_phone}\nDelivery: ${[order.shipping_address, order.shipping_city, order.shipping_region].filter(Boolean).join(", ")}\n\n${textItems}\n\nSubtotal: ${money(order.subtotal)}\nDelivery: ${money(order.delivery_fee)}\nTotal: ${money(order.total_amount)}`,
      html: `<div style="font-family:Arial,sans-serif;color:#25212b;max-width:640px;margin:auto"><h1 style="font-size:22px">New order received</h1><p>${storeName} has a new order. Payment is <strong>awaiting confirmation</strong>.</p><p><strong>Order:</strong> ${orderNumber}<br><strong>Customer:</strong> ${customerName}<br><strong>Phone:</strong> ${escapeHtml(order.shipping_phone)}<br><strong>Delivery:</strong> ${address}</p><table style="width:100%;border-collapse:collapse"><thead><tr><th style="padding:8px;text-align:left">Item</th><th style="padding:8px;text-align:right">Subtotal</th></tr></thead><tbody>${rows}</tbody></table><p style="text-align:right">Subtotal: ${money(order.subtotal)}<br>Delivery: ${money(order.delivery_fee)}<br><strong>Total: ${money(order.total_amount)}</strong></p></div>`,
    }),
  });
  if (!response.ok) {
    const result = await response.json().catch(() => null);
    throw new Error(
      typeof result?.message === "string"
        ? result.message
        : `Resend request failed with status ${response.status}`,
    );
  }
}