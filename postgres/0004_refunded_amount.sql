-- How much of an order was given back, for its receipt: a cancelled cake can be refunded in part. Null when Marina
-- refunded it in the CHIP portal and only marked it here, so the amount isn't known.
ALTER TABLE orders ADD COLUMN refunded_sen INTEGER CHECK (refunded_sen > 0);

-- Refunds already sent through CHIP: a pass gets everything back, and a cake's amount is in its history.
UPDATE orders o SET refunded_sen = o.total_sen
FROM order_events v WHERE v.order_id = o.id AND v.status = 'refunded' AND o.refunded_at IS NOT NULL AND o.kind = 'popup';
UPDATE orders o SET refunded_sen = round(replace(substring(v.actor FROM ', RM([0-9,.]+) through CHIP$'), ',', '')::numeric * 100)
FROM order_events v WHERE v.order_id = o.id AND v.status = 'refunded' AND o.refunded_at IS NOT NULL AND o.kind <> 'popup'
  AND v.actor ~ ', RM[0-9,.]+ through CHIP$';
