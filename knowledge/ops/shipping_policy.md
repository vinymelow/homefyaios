# Shipping policy and supplier ranges

Owner: you (E2 updates with real order data) · Loaded by: A1, A3, A4, A5, A9, E2
Review: monthly; weekly in Q4

Every delivery promise uses the **slowest** range of the product's supplier:
max processing + max transit, in business days. If a product's supplier is not in this
table, no agent may promise any delivery time for it.

## Suppliers
TODO(owner): replace the example rows with real suppliers and measured ranges.
| Supplier id | Name | Ships from | Processing (business days) min-max | Transit to US (business days) min-max | Carrier/method | Tracking | Duties (DDP?) | Products (handles or collection) |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| CN-01 | EXAMPLE supplier | China | 1-3 | 8-15 | ePacket/YunExpress | yes | TODO | TODO |
| US-01 | EXAMPLE US warehouse | US | 1-2 | 3-6 | USPS Ground Advantage | yes | n/a | TODO |

## Customer-facing shipping
Source: the store's published "Shipping policy" (Shopify SHIPPING_POLICY, last updated December 5, 2026, read
on 07/12/2026); thresholds set by the owner on 03 and 05/12/2026 (NL decisions D39, D46).
- Shipping rates: Free Shipping on orders of $9 or more; Priority Shipping $14.90 on any order (orders under $9 ship Priority only). Email line: "Free shipping on orders of $9 or more."
- Order processing cut-off time: Free Shipping ships within 1 to 3 business days; Priority Shipping ships within 12 to 24 hours, Monday to Friday
- Ships to: United States, Canada, United Kingdom, Australia and New Zealand only
- Tracking: a tracking code by email for Free and Priority Shipping, one per parcel
- Duties and taxes: not included; paid by the recipient if the country charges them
- Store page estimate: delivery 5 to 20 business days after shipping. This is the store's general estimate, not a
  measured supplier range: until a supplier row below is filled, agents still promise NO delivery time (Q-36).
- Never: "free shipping on your first order", "free worldwide shipping", "free shipping on everything".

## Standard lines (generated from the table)
- PDP: "Ships in {proc_min}-{proc_max} business days; delivery in {proc_min+tr_min}-{proc_max+tr_max} business days."
- Never "fast", "express", "2-day" unless a method in this table supports it.

## Christmas 2026 cutoffs (computed per product)
- US-shipping supplier: last order = Dec 17 − max processing days.
- Overseas supplier: last order = Dec 24 − (max processing + max transit) − 2 days.
- USPS recommended last ship date for Ground Advantage to the contiguous US: Dec 17, 2026.
Store the computed date per product in the app (E2); in manual mode list them here:
| Handle | Supplier | Cutoff |
| --- | --- | --- |
| TODO | | |
