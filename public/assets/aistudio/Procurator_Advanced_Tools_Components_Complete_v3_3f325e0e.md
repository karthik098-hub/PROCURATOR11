# Procurator — Advanced Tools & Components, Custom Toolboxes, Component Groups and Editing Fix

## Instruction to Google AI Studio

Upgrade the existing Tools & Components module in my current Procurator application. Version 2.10.8 has an editing problem: I cannot edit existing component details such as Type, Bin and other fields. Fix that problem as part of this upgrade. Inspect the actual repository and running interface to identify why editing fails. Implement the new functionality using the current app's architecture, components, data-access layer, database migrations, routes, themes and synchronization. Preserve every existing tool, component, note, file, category, bin, project link and inventory value. Do not replace the application or reset the database. Run the functional checks before claiming completion.

## 1. Storage-first organization — Toolboxes

The first part of Tools & Components should be Toolboxes. A toolbox is any real location or object where I keep tools or components. I may use a physical box, pencil pouch, purse, shelf, drawer, bag, cupboard, small organizer, desk or another location. The app must not limit me to a predefined set of storage types.

Open Tools & Components on a compact Toolboxes view with a corresponding Components view. Use the existing app's navigation and card/list patterns. Provide quick switching between Toolboxes, all Components and Categories. Add the dedicated inventory search and bulk import / Copy AI Prompt controls described in Sections 6A and 6B. Keep the existing Home shortcut and global search integration.

### Creating and managing a toolbox

- Provide + New Toolbox and an obvious Edit Toolbox action on existing storage entries. The only required field is a custom storage name. Optional details include description, custom color/icon, image, free-text storage type and location. Never require me to choose a predefined storage type.
- Allow nested storage for real-world organization. For instance, Room Shelf → Electronics Box → Compartment A. A purse can exist as a standalone location. Use a clear folder tree and breadcrumbs. Allow a storage container to contain components and, when applicable, smaller containers.
- Support rename, edit, move, optional drag-and-drop between containers, duplicate empty structure, favorite, archive and restore. Reject cycles and moves into a container's own descendants.
- Show each toolbox's name, optional location details, number of component entries or variants, total pieces when known and value when prices are known. Distinguish direct contents from totals including descendants. Use counts accurately, without counting a group itself as a physical item.
- Opening a toolbox shows its contents, nested toolboxes and Add Component action. Keep the selected location as context so newly added items are assigned there without asking again.
- Support moving a single component, an entire component group, or a particular variant or portion of its stock to another toolbox. Preview the affected items and quantities before committing bulk moves. Do not silently duplicate entries or delete existing stock.
- Let me inspect items without a storage location using an Unassigned Storage view. This is a filter and does not need to create a physical toolbox. If a nonempty toolbox is deleted, offer move contents to another location or unassign them according to the existing trash behavior. Never automatically destroy its component records.

Retain a usable list of all components independent of physical storage. A component stored in a toolbox should also be accessible in the overall Components view. Those views refer to the same record.

## 2. Entirely user-defined categories

Remove the mandatory predefined category choices from component creation. I want to create my own categories freely and use names relevant to my own collection.

- Provide + Add Category directly inside the category picker, and a Manage Categories page or drawer. Category selection is optional. Create, rename, edit its color/icon, optionally add subcategories, reorder and remove categories.
- An example user-created category could be Passive Components, Sensors, Microcontrollers, Mechanical Parts or Laboratory Tools. These are examples for testing only. Do not preload them into the user's real database.
- Keep categories independent of toolbox locations. The same category may contain items in different toolboxes, and one toolbox can contain items of many categories.
- Preserve categories already used by existing records. Migrate them into editable category records or retain their valid existing representation. Do not delete legacy data or repopulate hard-coded suggestions. A fresh inventory should start without preset categories.
- Provide search and inline creation by typing a new category name. Check duplicates within the relevant scope. Keep stable IDs so renaming does not break links or change the inventory.
- If a category with items is removed, show affected items and allow reassignment or leaving them uncategorized. Never delete the component merely because its category is removed.
- Use an Uncategorized filter for items without a category. Do not force a category solely to satisfy a validation rule.

## 3. Add Component — Single or Multiple

When I click + Add Component, the first choice should be **Single** or **Multiple**. Make these two options clearly visible. If I opened the action within a toolbox or a category, inherit that context automatically. Otherwise allow optional selection or assignment later. Keep creation fast and clean.

### Single mode

Single means one component or tool record with one primary model or type. The stock quantity may be greater than one. It does not mean I am restricted to one physical piece.

Use the current component form and existing fields, with editable name, optional type/model, quantity, price, custom category, storage toolbox/bin, description, condition and existing specifications where relevant. Require only fields independently necessary for a valid record. Allow unknown prices or quantities to remain unknown rather than inventing zero values. Make optional detail fields collapsible.

Examples: Arduino Uno, ESP32 DevKit V1, MPU6050, digital multimeter, screwdriver, 10 kΩ resistor.

### Multiple mode — component family/group

Multiple means I am creating a family of related components with different models, values or variants. For example, Capacitor may contain 100 nF, 10 µF and 100 µF. Resistor may contain 220 Ω, 1 kΩ and 10 kΩ. I do not want to add every capacitor as an unrelated top-level component.

The Multiple creation form should be extremely simple.

1. Choose Multiple.
2. Enter the group name, such as Capacitor.
3. Click Create.

The group name is the only required field. Do not ask for type, model, individual quantity, price, specifications or supplier when creating the group. If opened from a toolbox or category, inherit that context without adding mandatory fields. Optional category and storage may be assigned later from the group's inspector. Create the group even when it has no variants.

In the inventory list show an obvious expandable or clickable group card labeled Capacitor. Include a Multiple badge, variant count, derived piece count and value summary if known. Clicking it navigates to its own component-family page. Keep the existing app back navigation and breadcrumb.

## 4. Dedicated Multiple component page

Inside a Multiple group, show the group name, category and storage context, and a simple editable table. Provide + Add Component / Add Variant and allow adding a row without opening a large form.

The default quick-add UI must contain exactly three inventory fields.

| Type / Model | No. of pieces | Price per piece (₹) |
|---|---:|---:|
| 100 nF ceramic | 20 | 2.00 |
| 10 µF electrolytic | 10 | 5.00 |
| 100 µF electrolytic | 5 | 8.00 |

This is an illustrative example, not stock or actual purchase-price data. Do not create these sample entries in my database.

Type / Model must be free text supporting values, units, model numbers and different named variants. For example, 100 nF / 50 V, 10 kΩ / 1%, BC547, IRFZ44N and ESP32-WROOM-32. Accept Unicode and text such as µ, Ω and ±. Do not make me choose predefined models.

Use No. of pieces as the quantity field and Price as unit price by default. Show the current currency configuration; use ₹ if the workspace uses INR. Provide an optional compact price mode switch to enter the total price for a batch instead, converting accurately and visibly. Unknown price may remain blank. Do not ask for the same name, category, location or other metadata repeatedly for every variant. Inherit group defaults. Allow an existing variant's details to be expanded only when I want additional information such as another storage location, bin, supplier, notes, datasheet or specifications. Keep the rapid entry form limited to the three fields.

- Save each new row with Enter or Add. Provide Save and Add Another, keyboard tab navigation, and inline editing of all three fields.
- Support adding a batch of rows by pasting a three-column table or spreadsheet data with a preview. Validate data before committing. Highlight incorrect values and allow corrections. Do not silently misinterpret units or cost columns.
- Provide search within variants, sorting by model, pieces, price or storage, and multi-select operations.
- Each variant has a stable independent ID. Reuse shared component/stock mechanisms rather than duplicate inventory records. Distinguish a component group's identity from physical variants. A group may exist empty.
- If I enter the same model more than once, offer Add to existing stock or Create separate entry. Keep differing price, package, location or condition distinguishable. Never silently overwrite the old row or merge physical quantities when it would produce an incorrect total.
- Add a value column only as a derived display if there is space. Calculate it as quantity × unit price. Show total variants, total number of pieces, known total stock value and a count of entries whose price or quantity is unknown. In the example above, totals are 3 variants, 35 pieces and ₹130.00. Avoid floating-point rounding errors in monetary totals.
- Clicking a variant should allow detailed viewing and editing using the same existing component capabilities. Keep a quick edit path for its three core fields directly in the table.

## 5. Mandatory editing repair — currently broken in version 2.10.8

My current version 2.10.8 does not let me edit certain existing component fields, including Type and Bin. Resolve this as an actual functional bug. Implement editing for all existing components, older migrated components, newly created Single items, Multiple groups, and individual variants.

### Edit behavior

- Provide a visible pencil Edit action in the component list, detail view, group header and variant row. The existing Edit button must work. Offer inline editing for quick fields where appropriate and a full edit form for the complete record.
- When Edit opens, populate the actual saved values for name, category, type, model, quantity, price, bin, toolbox, descriptions, specifications, condition, other existing custom fields and applicable attributes. A missing or unassigned value must remain visibly empty.
- Type/model must be editable as text or through the existing valid custom type control. Let me enter new values. Remove restrictions that incorrectly require a predefined type value.
- Bin must be editable. Let me select an existing toolbox or nested compartment, enter a new custom bin using the supported storage model, or clear assignment. If the older app has separate Bin text and toolbox fields, inspect their actual meaning and preserve both where they represent different information. Do not overwrite old bin descriptions or force unrelated values into the storage tree.
- Category must be editable for existing items, including selecting a new user-created category, changing an old one and clearing it.
- Save, Cancel and validation must function correctly. A saved edit must immediately appear in the detail view, list, toolbox content, group summary, search and linked records. Cancelling discards only uncommitted changes. Closing with pending edits follows the existing app convention. Do not claim success if persistence fails.
- Update the existing record by stable ID. Never create a second component to simulate editing. Keep notes, attachments, project usage, expense references, created date, history and other links intact. Preserve fields omitted from a partial edit. Ensure blank, null, empty string and zero values are handled deliberately.
- Support editing a group's name, storage and category. Show how inherited values affect variants and retain any explicit variant-level overrides. Provide a clear apply-to-all action when changing values intentionally for the entire group. Avoid changing historically recorded locations or expense records without a relevant movement or edit.
- Allow conversion from Single to Multiple if requested explicitly, by making the original item a variant or otherwise preserving its ID and relationships through a validated mapping. Preview affected data and preserve total quantities and values. Multiple to Single must be allowed only when a safe unambiguous conversion is possible or when the user chooses an explicit supported conversion that preserves the remaining variants separately. Do not silently discard variants.

### Diagnose the actual issue

Inspect the existing version 2.10.8 code, including the form initialization and controlled inputs, selection ID, field mappings, edit mode flags, validation and type coercion, state store/cache, renderer-to-preload bridge and desktop persistence update handler, and any web-preview persistence adapter. Check for disabled or read-only fields, missing change handlers, option values that do not match saved data, stale initial state, incomplete update schemas, missing SQL update columns, incorrect IDs and rejected or ignored updates. Use actual reproduction and diagnostics to decide which fixes are needed. These are possible causes, not claims about what is wrong.

Repair the complete edit pipeline, including actual persistence and refresh behavior. If any schema/data adapter changes are necessary, migrate safely before reading or writing the new fields. Update the relevant automated regression tests. Do not introduce an alternative editing screen that bypasses the buggy underlying persistence code without fixing it.

Demonstrate editing an existing component originally created in version 2.10.8: edit Type, Bin, Category, Model and any other supported fields; save, switch to another page, reopen the item, restart the application and verify that the values persist. Verify the original record ID, notes, attachments, links and inventory quantity are retained.

## 6. Advanced but practical inventory functions

Keep the everyday interface simple. Place advanced management functions under contextual menus or collapsible panels.

- Search globally by component/group name, variant/model, value, storage path, bin, custom category and supported specifications. Results should open the exact item or variant. Search for “100 nF” and show the parent group plus its precise location.
- Allow views for all components, toolbox contents, custom categories, groups, low stock, out of stock and unassigned inventory. Use optional per-item stock thresholds with no mandatory default.
- Enable Receive Stock, Allocate to Project, Return from Project, Transfer Allocation, Use/Consume Stock, Move Stock and Adjust Quantity. Show the quantity before and after the action, date, optional purpose and project link. Confirm large or destructive adjustments. Preserve a useful movement history and prevent negative quantities by default.
- Support stock spread across multiple toolboxes/compartments through compatible location-specific stock records. Distinguish the same variant from the quantity currently held at each location. Moving five of twenty pieces creates a transfer rather than five additional pieces. Maintain consistent quantity and value totals.
- Keep purchase/stock cost distinguishable from current market price. Use the user's recorded price unless they explicitly update it. Support optional batch purchase history when multiple prices exist. Derive total value from actual recorded quantities and costs; label unknown or partial totals clearly. Keep monetary amounts in the system's supported precise representation.
- In the Components view, offer compact cards/list and table, optional thumbnails, favorites, multi-select, bulk move, export filtered inventory to CSV/JSON or printable reports, and import preview for supported inventory formats. Reuse existing export/import helpers and validate incoming data.
- In the existing Projects module, make + Add Component a quantity-based stock allocation with an immediate reduction in available stock after confirmation, as specified in Section 6C. Keep Link as Reference as a distinct informational action that intentionally leaves quantities unchanged.
- Preserve existing project expenses and Money Manager links. Offer optional Record Purchase / Link Existing Expense actions through existing finance mechanisms. Never create a duplicate expense merely because I enter a component price or migrate a component. No external paid service or inventory account is required.

## 6A. Dedicated inventory search — find exactly where something is stored and how many pieces I have

Make the search system a primary function inside Tools & Components. Place a prominent, always-available Search Inventory field near the Toolboxes and Components navigation, visible from the overview, inside a toolbox and inside a Multiple group. It should search the entire inventory by default, with an optional This Toolbox / This Group filter. Integrate the same search provider into Procurator's global workspace search. Make it fast, responsive and usable offline.

### Component and value matching

Search by names, model numbers, component values, units, type, group name, user-defined categories, free-text bin, complete toolbox path and supported specifications. Include independent variants inside Multiple groups. A search for "10F" should discover a component or variant identified as 10F or 10 F even if it is listed under a group called Capacitor. Preserve the original stored text and show it on the result.

- Index normalized searchable forms while preserving meaningful symbols, case-sensitive SI prefixes and distinctions between quantities. Support common equivalents such as µF, μF and uF; normalize spacing between number and unit, Unicode ohm symbols and common model-number formatting. The exact value 10 F is different from 10 µF, 10 mF and 100 F. Do not combine their stock totals. Case-insensitive title/model matching may suggest informal spellings, but electrical-unit parsing must not equate milli with mega or otherwise alter engineering quantities.
- Rank exact names, models and equivalent value matches above prefixes, partial text, descriptive mentions and fuzzy suggestions. If the query lacks units, is ambiguous, or has several distinct models, group results by their actual item identity and clearly show the distinction. Label partial/related results separately from exact matches. Never imply that related matches contribute to the exact-match quantity.
- Recognize a value mentioned only in a description or note as a lower-priority text match, rather than proof of the variant's actual capacitance, resistance or rating. Keep notes protected by their existing permissions.
- Use the existing search infrastructure or an indexed local inventory search. Update indexes after edits, receiving or moving stock, import, rename, deletion, migration and sync. Search results must show the current committed data without requiring a restart.

### Results

For each distinct result, show the actual component name, family/group if applicable, exact model/value, relevant category, total known pieces across its stock records, and the storage breakdown. Present each physical location as a clickable, full breadcrumb. Display legacy bin text or the specific compartment, even if it has not been mapped into the toolbox hierarchy. Show unassigned stock clearly. If quantities are partly unknown, say so instead of treating them as zero. Show total tracked, available in storage, and quantities allocated to projects as mandatory headline counts, with separate category for reserved or permanently consumed stock where relevant. Follow Section 6C to reconcile the quantities. Keep totals based on unique current stock records, with no duplication from multiple categories, aliases, group parents or linked projects.

Example result for an exact query "10F" using illustrative quantities:

| Component / Model | Toolbox location | On hand |
| --- | --- | ---: |
| Capacitor — 10 F supercapacitor | Room Shelf / Electronics Box / Bin A | 5 |
| Capacitor — 10 F supercapacitor | Purse / Small Pouch | 2 |
| Total known pieces for this variant | Across both locations | 7 |

Do not populate this example in the actual inventory. If another variant is 10 µF, show it only in appropriate related results when useful and exclude its stock from this total. If distinct 10 F variants have different voltage ratings, show their own counts, model names and locations; provide a clearly labeled combined total for all exact 10 F value matches only if the query is intentionally value-based.

Clicking a result opens the exact Single item or Multiple variant and highlights the selected stock location. Clicking a location breadcrumb opens the corresponding Toolbox, including nested compartments. Provide filters for in stock, out of stock, category, storage and available quantity, with compact sorting by relevance, name, location or stock. Show a helpful no-result state with a direct Add Component or Import Inventory action. Do not automatically create a new component merely because there was no match.

### Mandatory toolbox editing and location repair

Treat toolboxes as fully editable inventory records, including containers already present in the older database. Add a pencil/Edit Toolbox action to each card, its detail page, the storage tree context menu and search result context where applicable.

- Prefill and allow editing all persisted toolbox fields, including name, parent location, optional descriptive location, type/free-text storage form, bin/compartment name when applicable, description, color, icon and optional image. Every edit should use the same validated service whether it starts from a card, tree or detail page. Allow assigning and clearing a parent, with cycle checks. No required predefined storage type.
- Fix any read-only controls, stale form values, invalid mappings, missing IPC properties, missing persistence fields or disabled save actions discovered in the actual implementation. Do not infer a root cause without reproducing it.
- Keep the same toolbox ID after a rename or edit. Update the storage breadcrumbs, inventory search, location pickers, linked component views and nested descendants immediately. Moving a toolbox moves its location in the hierarchy while preserving the physical quantities and identities held inside it.
- A toolbox rename or move must never duplicate, delete or change stock quantities, pricing, notes, project links or existing historical movement records. Preserve the previous path where historical movements intentionally stored it as a snapshot. Use the newly resolved path for current inventory.
- Persist edits across navigation and a full restart. Provide Save, Cancel and validation/error messages with retry. Offer undo/restore according to the existing app's supported conventions. Test the legacy Bin editing repair alongside the toolbox editing repair.

## 6B. Bulk Import Inventory and Copy AI Prompt

I may own dozens or hundreds of components, and entering each manually is difficult. I want to describe the components I have, their types and models, the boxes or shelves where they are stored, piece counts, prices and available information to any AI assistant. The AI should return a compatible file. When I import it, Procurator should automatically create all the required toolboxes, categories, Single items, Multiple groups, variants and stock assignments in one reviewed batch.

### Interface and workflow

Put **+ Add Component**, **Import Inventory** and **Copy AI Prompt** next to each other in Tools & Components, including the All Components view and an appropriate responsive menu. Make Import and Copy AI Prompt reachable from Toolboxes and Multiple groups. Add a Format Guide and Download Example File action.

Support choosing JSON files (.json or .procurator-inventory.json), dragging them into the importer, and pasting compatible JSON directly. If the user pastes a complete fenced JSON answer, allow stripping a single enclosing Markdown code fence before parsing. Also offer a CSV/spreadsheet paste or CSV file adapter for tabular inventory; map its columns to the same validated import model. Do not require a specific AI service, API key, internet access or subscription for the importer itself.

The Copy AI Prompt button must copy a self-contained inventory-generation template with the current complete interchange specification and a valid example. It must work in a new conversation with any AI assistant. Include an optional input where I can describe my inventory before copying, and allow a placeholder for the AI conversation if I prefer to write the inventory there. Work without accessing existing private records. Optional information about existing toolbox paths or categories may be attached only when I deliberately choose to include it. Never assume permission to share my existing inventory, notes or files with an external AI. The app should merely copy the chosen text to the clipboard.

Workflow:

1. Open Tools & Components and click Copy AI Prompt.
2. Paste it into any AI and describe what I possess, optionally using my own inventory list or photos with enough information for the AI to identify items. Ask the AI to return the compatible file.
3. Download the resulting JSON or copy its contents.
4. Import it into Procurator. Show a clear editable preview of the inferred storage hierarchy, category paths, component groups, model variants, quantity, price and any unknown values.
5. Click Import All after reviewing the batch. Create all approved records and relationships in one operation. No need to press Save for every component.
6. Show a summary with counts of newly created toolboxes/categories/groups/items/variants, stock added or adjusted, rows skipped, and unresolved entries if allowed. Provide a link to view imported items, and a recoverable import batch history.

When importing from a particular toolbox or group, offer that location/group as the default for entries whose context is omitted. An explicitly supplied location or group always takes precedence, and the preview must indicate inherited/default assignments. Allow assigning unknown location entries to Unassigned Storage or setting a specific location before committing.

### Official versioned inventory interchange format

Use a clear portable JSON contract independent of database table names, local runtime IDs and renderer implementations. Implement one authoritative validator and generate the in-app Format Guide, sample and Copy AI Prompt from the same contract. Keep legacy import adapters where applicable. The following version 1 contract is a proposal to implement consistently; if the existing app has a functioning versioned inventory contract, extend it compatibly and publish its exact real fields instead.

The canonical portable payload has this shape:

```json
{
  "format": "procurator-inventory",
  "schemaVersion": 1,
  "items": [
    {
      "mode": "multiple",
      "name": "Capacitor",
      "categoryPath": ["Passive Components", "Capacitors"],
      "description": "Common capacitor family notes",
      "variants": [
        {
          "model": "10 F / 2.7 V",
          "description": "Supercapacitor",
          "specifications": {"capacitance": "10 F", "voltage": "2.7 V"},
          "stock": [
            {
              "toolboxPath": ["Room Shelf", "Electronics Box", "Bin A"],
              "quantity": 5,
              "price": {"amount": "12.50", "currency": "INR", "basis": "unit"}
            },
            {
              "toolboxPath": ["Purse", "Small Pouch"],
              "quantity": 2,
              "price": null
            }
          ]
        }
      ]
    },
    {
      "mode": "single",
      "name": "MPU6050",
      "model": "GY-521",
      "categoryPath": ["Sensors"],
      "description": "IMU module",
      "stock": [
        {
          "toolboxPath": ["Room Shelf", "Electronics Box", "Bin B"],
          "quantity": 2,
          "price": {"amount": "160.00", "currency": "INR", "basis": "total"}
        }
      ]
    }
  ]
}
```

This example illustrates the file structure only. Prices and quantities are arbitrary sample values, not facts about my possessions or market prices. Do not seed these records, and do not include the example in the imported user's actual inventory.

Define the contract precisely:

- Require the top-level format "procurator-inventory", integer schemaVersion 1 and items array. Each item has a mode ("single" or "multiple") and a nonempty name. A Single item has an optional model and stock array. A Multiple item contains a variants array; do not store stock on the parent group. Each variant requires a nonempty free-text model and stock array. Empty arrays represent an empty group or a component with no supplied stock records; do not invent a physical quantity.
- Optional categoryPath and toolboxPath are arrays of nonempty names ordered from outermost/root to innermost/leaf. null or omitted means unassigned/unspecified. A category path on an item is its default; optional variant-level categoryPath can override it if supported. Each stock entry identifies its exact toolboxPath and may include optional binLabel when a separate legacy bin text is meaningful. A missing location can inherit the explicitly selected import context. Preserve full paths so two bins with the same name under different shelves stay distinct. Do not split arbitrary names on slashes.
- Each stock entry requires quantity as a nonnegative integer or null (unknown); preserve zero as known out of stock. Price may be null if unknown. A known price object has a nonnegative exact decimal string amount, ISO currency code and basis "unit" or "total". Never assume that "₹100 for 10" is a unit price. Retain the basis and calculate unit cost from a known total and positive known quantity when possible. For missing quantity, retain the specified known price and flag unavailable calculations. Preserve recorded precision and avoid mixing currency totals or inventing exchange rates.
- Support optional plain-text description and notes, and specifications as a string-to-string object, for items or variants. Store imported technical descriptions in existing editable metadata and optional notes using the canonical Notes service if the user approves creating those notes. Do not automatically link arbitrary external files, fetch online images or execute markup. Preserve original component model/unit spellings and Unicode. Technical information supplied as an AI suggestion must be distinguishable from user-confirmed inventory facts.
- Optionally document safe supported metadata for toolbox/category labels, colors and descriptions separately. Names and complete paths are sufficient for basic import. Use stable local IDs created/resolved during import rather than accepting external AI-provided internal IDs. Use any optional external import reference solely for deduplication or provenance after validation. Reject or explicitly migrate unsupported format versions.

### Actual clipboard prompt template

Implement this copyable wording, incorporating the complete current supported schema, field definitions, allowed enums/defaults and example from the same source as the importer. The generated prompt must never leave the technical specification placeholder unresolved.

```text
Convert my inventory description into a complete, valid Procurator Tools & Components inventory JSON file.

MY INVENTORY:
[Paste my actual list, types/models, quantities, toolbox or bin locations, prices, and descriptions here. If I provide pictures or a spreadsheet, use only the reliably readable details.]

Use Single for an individual component or tool with one primary model, even if it has several pieces. Use Multiple for a family such as Capacitor, Resistor or Transistor when I describe multiple distinct variants/models in that family. Group related variants appropriately without merging different electrical ratings or model numbers. Every variant must retain its exact type/model and all known physical stock locations. Store full storage and category paths as ordered arrays of names. Use names and labels I provide. If a location or category is unknown, leave it unassigned; do not invent a physical location, preset category, quantity, purchase price or piece count.

Separate unknown values from zero. A price must specify its currency and whether it is per piece or for the entire batch. If my wording is ambiguous about the price basis, ask a concise clarifying question or leave that price unresolved rather than guessing. Preserve exact values and units, including distinctions between F, mF and µF, and between m and M. Do not count the same physical stock multiple times. If a model is kept in two locations, keep the stock breakdown for both locations.

Preserve my supplied component information in description, specifications and optional notes. If I explicitly request additional technical background, label AI-supplied uncertain details as unverified and do not fabricate specifications, stock or prices. Ask for clarification when an item cannot be reliably identified from my input.

Follow this exact current Procurator inventory format and example. Use the provided field names, JSON types and supported schema version.

[Automatically insert the full supported field reference and valid sample payload.]

Return one complete downloadable .procurator-inventory.json or .json file containing strict JSON. If you cannot attach a file, return the entire payload in a single JSON code block. Do not output only a prose explanation, incomplete snippet, placeholder inventory record or unrelated format. Validate it before returning, including quantities, price basis, paths, item mode and variants. The final file should contain only the inventory I actually asked to import, not the sample data.
```

Provide a View Prompt action and actual clipboard success/error feedback. The Copy AI Prompt action should not need to read the user's clipboard. If programmatic copying fails, show the text and allow manual copying. Add help explaining how to import a file or paste the answer from an AI.

### Matching existing inventory and preventing duplicates

Before writing anything, resolve storage paths and category paths against existing records using a consistent, documented name-matching rule scoped to the parent. Display matches and new records clearly. Reuse exact matching paths and create missing ones in parent-to-child order. If matching is ambiguous, show the alternatives and allow selecting or creating the intended record. Do not merge similarly named but different boxes.

Match Single items or Multiple groups using explicit, deterministic candidate criteria (mode, confirmed name, category and relevant model); for variants, scope model matching to their confirmed group. The preview should show which rows would become new records or update/add stock to existing ones. Do not overwrite real information simply because an AI reused a name. Let me choose per batch or conflict between Add as new entry, Add to current quantity, Set counted quantity to imported amount, Update selected metadata, or Skip. Make the effect and before/after quantities visible. Default to safe creation for new items and skip/unresolved for ambiguous existing matches. Imported descriptions and notes must not erase content I already have.

Detect identical normalized files or batches using a stable import fingerprint and record completed import receipts for accidental duplicate prevention. Re-importing an already-applied batch should warn and default to skip. Explicitly allow intentionally receiving another identical stock batch after user review. An imported file may describe current total stock or new purchased stock; do not treat a stock count as an extra receipt without the user's chosen meaning. For example, if I already have five pieces and the file says five, the preview must distinguish setting the count to five from adding five to reach ten.

Perform the approved bulk import transactionally, including storage/category creation, items and variants, validated stock updates and any approved note creation. Do not automatically record new finance expenses. Make a failed or canceled import leave existing data unchanged. Provide rollback/Undo Import only when supported safely; reverse the import through the existing journal rather than discarding later edits or movements. Keep an import history with the time, source filename when available, result counts, applied decisions, and recovery references. Respect normal backup, trash and sync behavior.

### Import security and performance

Parse structured data safely, validate before committing, and enforce documented file-size, nesting, string-length, record-count, numeric and currency limits that accommodate at least thousands of inventory variants. Treat AI output and imports as untrusted data; reject duplicate/ambiguous keys if detectable, executable data, prototype-pollution keys, invalid paths and invalid quantities/price data. Never evaluate generated code or HTML, grant system privileges, open arbitrary local files or fetch embedded resources. Optional content should be stored as plain text or passed through the existing safe note sanitization process. Show actionable errors with exact record/field paths and allow editing or re-importing corrected data.

Support a fast batch preview and virtualize large tables. Reflect changes immediately in toolbox totals, component-group totals, search results and stock movement summaries after an approved successful import. Update the shared schema, tests, Format Guide, sample and generated clipboard prompt together whenever the supported contract changes.

## 6C. Mandatory project component allocation and stock accountability

I want the Tools & Components inventory and the Projects module to work together automatically. When I add an existing component or a specific variant to a project, ask me how many pieces are needed, subtract that quantity from available inventory immediately after I confirm, and keep a record of exactly which project received the pieces. When I search for a component or value later, I must see how many I own, how many are available, where the remaining pieces are stored, and where the other pieces are currently used.

### Project workflow

Add a Components / Materials section to each existing project, using the current project detail layout. Provide a prominent **+ Add Component** action and reuse the same searchable component picker when selecting Add to Project from a Toolbox, component detail page, variant page or inventory search result. The standard Add Component to Project action is a real allocation of a chosen quantity. If I only want a knowledge/reference relationship with no stock change, provide a clearly separate **Link as Reference** action. Never make the ordinary quantity-based add operation behave as only a hyperlink.

1. Open a project and click + Add Component.
2. Search the complete inventory by component name, type/model, value, group or storage location. The picker must include the exact independently tracked variants within Multiple groups. For a group such as Capacitor, I must choose the actual model/value before allocating stock. The group itself is not a stock item.
3. Show the item name, model, total known quantity, available quantity, already assigned quantity and relevant toolbox paths. Ask **How many pieces?** with a positive integer input, a visible maximum available quantity, and the displayed actual stock. A single reusable tool may use a quantity of one. Support accessible keyboard input and touch.
4. Show the originating Toolbox/Bin or allow choosing one. If all requested pieces are available from one location, preselect it when appropriate. If they are stored across several locations, propose a transparent allocation breakdown and let me change it (for example, take two pieces from Electronics Box / Bin A and three from Shelf / Drawer B). The sum of source quantities must match the requested quantity. Do not silently choose an unknown or unavailable source.
5. Show a concise preview of the quantity and before/after available stock. Confirm **Add to Project**. Commit the relationship, project allocation, inventory change and movement history together. Immediately reflect the result in the project and every inventory view, without reopening the app.
6. Support adding several different variants to a project in one reviewed batch with a quantity for each. Report unavailable rows before committing. Offer an explicit choice to remove invalid rows, rather than partially committing entries without notice.

For example, if I have 20 pieces of a 100 nF capacitor and choose five pieces for Project A, the available count becomes 15 and the component shows five assigned to Project A. If I then add three pieces to Project B, the available count becomes 12. The original total of 20 remains visible and the two project allocations remain independently traceable.

### Single source of truth and stock definitions

Use clearly named, consistent quantities in all views. Define these counts with the actual existing stock schema and preserve its existing meaning where possible.

- **Total tracked / Total pieces:** current accounted-for physical inventory, including known pieces still available in storage and known pieces allocated to ongoing or completed projects that remain part of my collection.
- **Available:** known pieces free to be assigned to another project. These are the immediately usable physical quantities held at specific toolbox locations or in explicitly unassigned storage.
- **In Projects / Used in projects:** known pieces currently allocated to projects, whether checked out for experiments, installed, in use or reserved as unavailable when a reservation feature is supported. Show the exact project breakdown. These pieces cannot be allocated again until returned or transferred.
- **Returned:** pieces moved from a project back into available storage. Return updates current counts and remains recorded in movement and project history.
- **Consumed / Lost / Disposed:** permanently removed pieces, if explicitly recorded. Separate them from currently owned tracked stock. Provide cumulative consumption history by project, including pieces permanently used in that project. A component soldered onto a device I still own can remain allocated/installed in the project without being marked disposed. Users must explicitly choose a permanent consumption/loss/disposal action.
- **Total received** may be shown in inventory history as cumulative receipts or recorded stock acquisition, distinct from the current total.

For the ordinary case with no other stock states, Total tracked = Available + Assigned to projects. If the current app separately handles damaged/quarantined/unavailable stock, include its explicitly labeled quantity in the complete stock reconciliation. Never count the same piece both in toolbox availability and active project allocation. Use a single authoritative ledger or balance model, and derive the displayed numbers consistently. A project allocation is an internal transfer of stock accountability, not a new purchase or permanently removed inventory by default.

A Multiple group contains different models and values. A group summary may display aggregate totals across variants with a label explaining the aggregation. Searching or allocating a particular model must use only its own exact variant stock. Do not total dissimilar model/value matches together. Preserve unknown quantities separately and require a confirmed known available quantity or explicit validated stock adjustment before allocating against unknown inventory.

### Project component table and lifecycle

In a project, display a compact table/list of allocated components with the exact model/name, assigned quantity, original toolbox/bin (and optional current project storage path if provided), status, allocation date, recorded price/cost if available, and Edit / Return actions. Include the current project status using existing project records. Clicking a component takes me to its inventory detail. Clicking a location opens its toolbox; the origin remains available in history even if the physical location was subsequently renamed.

When editing a quantity, calculate the difference against the existing active allocation rather than deducting the entire new quantity a second time.

- Increasing a project quantity from five to seven consumes only two additional available pieces. Check availability and source location at commit.
- Decreasing an assignment from five to three requires accounting for the remaining two pieces. Default the dialog to Return to Storage if they physically return; allow transfer to a different project or explicitly record consumed/lost when that is what happened. Show the effect before confirming.
- Returning an allocation increases available stock by the returned quantity at the selected toolbox or compartment. Default to its still-valid original location, but allow choosing another or unassigned storage. Support partial returns and record the event. Do not return more than currently assigned.
- Transferring assigned stock from Project A to Project B changes project usage and history, without temporarily adding or duplicating available pieces. Confirm the transfer with both project names.
- Removing an allocation or deleting, dropping or archiving a project must require an explicit decision about still-allocated physical stock: return it, transfer it, retain the recorded project assignment with an archived-project label, or record permanent consumption/loss as applicable. Never silently restock items still installed in a completed project. Completing a project must preserve assignments by default. Keep enough archived usage history to explain where each quantity went.
- A permanent consumption event removes the corresponding active allocation from current owned inventory, retains the historical component/project attribution and shows consumed quantity separately. Do not later allow these pieces to be returned unless the user explicitly records an appropriate correction. Provide a clear undo/correction workflow using the existing history conventions.
- Cancelling an unfinished Add/Edit/Return dialog must leave stock unchanged. A failed save must show an error and preserve the last committed balances. A repeated click or retry of one committed action must never allocate the same batch twice.

Make the Project detail screen display totals for components allocated to that project, with optional cost summary from recorded inventory costs. Link to the existing project expense and Money Manager mechanisms only as explicitly supported. Allocating inventory should not automatically create a new expense from an earlier purchase, charge the user twice or invent a price. Keep note, chart, resource and other non-inventory references unaffected.

### Search inventory with complete stock and usage breakdown

Enhance the Search Inventory feature with **Total**, **Available**, **In Projects**, and optional **Consumed History** quantities on each matched exact component/variant result. Show the actual storage paths with available quantities and a separate projects list with names, active quantities and links. Use the existing project name and current project status by stable ID, so renaming or archiving a project remains traceable.

Example search result for "100 nF" using illustrative data:

| Stock status | Quantity | Location / project |
| --- | ---: | --- |
| Available | 8 | Electronics Box / Bin A |
| Available | 4 | Shelf / Drawer B |
| In project | 5 | Project A — Signal Filter |
| In project | 3 | Project B — Sensor Circuit |
| **Total tracked** | **20** | **12 available + 8 in projects** |

The result should display the three headline numbers 20 Total, 12 Available, and 8 In Projects. Show where each remaining quantity is physically stored and which projects have the rest. A user should be able to expand the usage details, click an exact toolbox or project, and add remaining stock to a new project through the same quantity dialog. Other users' inaccessible projects or protected metadata must follow existing permission rules without misleading counts.

If I search for "10F", the same count-and-location breakdown applies only to matching 10 F variants, not 10 µF variants. Keep the earlier normalized-search, partial-match separation, category filters and variant-level matching. Add filters In Stock, Fully Allocated, In Projects, Out of Stock, and optional Select Project. Show no available stock when the total is fully assigned while still showing the model and project locations. Distinguish known zero from unknown. Index search results from the current committed balances, and update after allocation, quantity edits, transfers, return, permanent consumption, storage move, stock import, backup restore and sync.

Use the same totals and breakdown in the Components list, Single detail, Multiple variants table, group summary and toolbox contents. Toolboxes display physically available pieces held there, with an optional link to project history for dispatched pieces; do not falsely show assigned pieces as still physically stored in their original toolbox. The overall inventory view includes pieces currently attached to projects. Provide an expandable **Where are my pieces?** section in each item/variant detail.

### Persistence, concurrency, migration and bulk inventory imports

Inspect the actual project-component relationship implementation and inventory update pipeline. Reuse an existing allocation/stock movement system if one works. Otherwise add versioned, normalized, transaction-safe allocation and movement records linked by stable IDs to the exact Single item or variant, project, stock location/lot and applicable recorded cost. Include quantity, status, date/revision, remaining allocation balance or equivalent derived values, and operation identifiers for idempotent retries. Preserve unit-level traceability where the app already supports it. Transactions must check availability against freshly committed stock, enforce nonnegative counts, and update allocation and inventory atomically. If two simultaneous operations attempt to allocate the same remaining pieces, complete only a valid operation and show a conflict or reduced availability for the other. Validate on the desktop persistence boundary and the web adapter, not only in UI fields.

Use the application's existing sync and conflict-handling mechanisms where available. Never silently discard an assignment or duplicate quantities on reconnect. If a concurrent offline assignment cannot be reconciled automatically, surface the conflict and let the user resolve the physical stock instead of allowing invisible negative stock. Include allocation and return history in backups, restores, supported exports and inventory search. Preserve all stable references through name/location changes and group conversion. Test migrations against disposable copies of older databases including version 2.10.8.

Do not automatically decrement existing project reference links from an earlier app version. They may represent information rather than physically assigned stock, or their inventory effect may have already been recorded. Preserve confirmed legacy quantities and movement history; identify unquantified legacy links separately and offer a review action to confirm actual quantities and whether the stock has already been deducted. Do not count a legacy link as a new allocation without that decision.

Retain the previous AI-generated inventory import workflow and portable format. On import, clearly distinguish stock physically available at a specified toolbox from existing project allocations. Default imported quantities for toolbox entries to the user's chosen available-stock count/receipt semantics. Never overwrite or erase active project assignments when importing a physical inventory count or set-count update. Re-import remains idempotent unless the user explicitly chooses another receipt. If adding a separate optional project-allocation import capability, only honor explicit project names/quantities supplied by the user, resolve exact project and variant IDs with a review preview, and ensure the import specifies whether its quantities are already deducted or still available. Do not infer allocations from descriptive text or invent projects automatically. Keep schema, format guide and Copy AI Prompt compatible.

### Project allocation acceptance tests

Use disposable fixture data containing 20 pieces of an exact 100 nF variant across two toolboxes. Start with all 20 available and zero assigned. Add five pieces to Project A using the actual Projects UI and verify 15 available, five in Project A, total 20. Add three to Project B and verify 12 available, eight assigned, total 20. Search exact "100 nF" and verify its location and project breakdown reconcile without counting group parents or related models.

Edit Project A from five to seven and verify only two extra pieces are deducted (10 available, 10 assigned), then return two pieces and verify 12 available again. Transfer an assigned piece from Project A to B without changing available count, then partially return it to a different toolbox and confirm the destination path and total. Verify completing a project keeps its stock assigned. Attempt to allocate more than available, retry the same confirmed operation, submit competing requests, cancel a dialog and simulate a persistence failure; no negative, duplicated or orphaned balance may result.

Test permanent consumption, archived project usage, exact search unit matching, reusable tools, group variants, legacy unquantified references, import count updates while projects already have assignments, and restart/backup/restore persistence. Confirm no extra expense is accidentally created. Verify a full project delete/return workflow with explicit disposition. Record actual test results and any remaining unverified desktop/sync checks.

## 7. Preserve the component Notes feature, attachments and other integrations

Retain the previously specified Tools & Components Notes integration, including direct inline copy/paste and editable canonical notes. Extend it to individual Single items, Multiple groups for common learning notes, and individual variants for model-specific notes and datasheets.

- Each relevant detail page supports Paste / Quick Note inside the current component, + New Note, Link Existing Note, drag-and-drop existing notes, editing existing notes inline, searchable note list and Open in Notes.
- Use the existing Notes editor and save pipeline. A pasted explanation, rich text, screenshot, image, table, code snippet, formula, link or available attachment must use the existing safe clipboard/import logic. Do not require opening the main Notes tab first. Preserve supported formatting and local managed assets. Respect normal permissions and protected Safe Notes restrictions.
- Keep one canonical note body and stable many-to-many relationships. General Capacitor notes can be linked to the group and a datasheet to a specific variant. Show inherited group resources separately if displaying them at variant level. Editing a note in one place updates the same record everywhere.
- Preserve normal datasheet, document, image and resource viewer behavior. Support relevant Bloc chart links and existing deep links without duplicating chart content. Unlinking or deleting an inventory item must never delete its linked notes, charts or project documents.
- All location, category, group and model changes should preserve the stable IDs used by relationships. Update global search, Quick Access and recent items using the existing mechanisms.

## 8. Migration, data model, UI and performance

Inspect the real implementation first. Model the distinction between user-defined storage locations (optionally nested), custom categories (optionally nested), component records or groups, independently editable variants, quantities and location-specific stock lots as needed. Prefer extending existing tables and shared types with backward-compatible fields or normalized relations. Keep one source of truth for each count and cost. Reuse current persistence, validation and migrations, including transaction handling. Avoid a second inventory database.

Existing components from version 2.10.8 and other prior versions must remain accessible. Treat an existing standalone item as Single unless the existing database already contains a genuine group. Preserve all existing IDs, quantities, recorded price semantics, model names, bin fields, category data, notes, images, file references and links. Convert actual used legacy categories or explicit existing storage records into editable counterparts if the schema needs it. Existing unassigned inventory can remain unassigned. If a bin text is ambiguous, retain it intact for the user to map later. Do not guess physical storage locations or merge distinct items. Never replace real records with examples.

Run a safe transactional, versioned migration on disposable old-database copies before using it with real data. Follow the app's existing backup and restore mechanisms. Validate references and prevent storage tree cycles. Update desktop and web-preview adapters, query invalidation, sync serialization and conflict handling when those mechanisms exist. Preserve offline editing and correct persistence on restart. If a platform or sync mode cannot be tested, report it honestly.

Keep the existing Procurator appearance, theme tokens, dark/light/custom themes, compact layouts and home arrangement. Prefer a usable storage tree or collapsible sidebar, a responsive content panel and contextual actions. Avoid making Toolbox cards excessively large. Support mobile/narrow-window drawers, touch and accessible keyboard navigation. Keep fast-add fields near the selected context; do not bury them in a multi-screen wizard. Do not add an always-running background process.

## 9. Concrete acceptance tests

Run these tests on disposable data using actual user interactions and persistence. Do not inject the example data into the real user's database.

1. Create three custom toolboxes named Shelf, Purse and Electronics Box. Nest Electronics Box below Shelf and rename it. Add a compartment and test move/navigation. Attempt an invalid cyclic move and verify rejection.
2. On a fresh inventory with zero preset categories, create a category named Passive Components from the Add Component form. Rename it and verify existing references update. Remove a category and ensure its items remain accessible. Verify existing legacy categories are preserved after upgrade.
3. Add a Single record for MPU6050 with two pieces and a sample unit price, assign it to a toolbox and find it from All Components and that toolbox. Change its model, type, bin, category, price and quantity; save and verify the same ID with all data persisted. Open its notes and existing attachments.
4. From + Add Component choose Multiple. Enter only Capacitor and create the group. No additional model, price, quantity or category fields are required. Open the group and add three rows via the minimal Type / Model, No. of pieces and Price form. Using the table in Section 4, verify 3 variants, 35 pieces and ₹130 known value. Rename the group and edit an individual row; verify totals recalculate.
5. Add a duplicate variant; check explicit merge or separate-entry behavior. Enter Unicode model names, zero quantity, unknown price and invalid negative values. Confirm correct validation, no accidental duplicate records and no mistaken zero price for unknown.
6. Test actual version 2.10.8 records with prior Type/Bin data. Record original IDs and old values. Change Type, Bin, model, category, description and other editable attributes, save, leave the module and restart. Verify values persisted and all existing relationships survived. Test Cancel, save failure/Retry and update with existing notes and project links. Add regression tests for the diagnosed failure mechanism.
7. Transfer five pieces of one variant to another toolbox and confirm the original total and global value remain unchanged. Check the exact storage path, event history, low stock views, duplicate prevention and safe deletion behavior.
8. Link a common note to a group and a model datasheet to a variant. Paste directly into the variant Notes area, verify the canonical note and its backlink, edit the same note from main Notes and confirm reflected updates. Allocate a chosen quantity of a variant to a project, verify the correct available balance decreases and assigned quantity increases, and verify the same item can still be linked as an informational reference without stock change. Neither operation should create a duplicate expense.
9. Test all relevant imports, exports, backup, restore, existing sync, search, themes, narrow layouts, and the actual desktop and web-preview persistence paths. Test migration from old data and ensure there are no orphaned relationships or unintended costs. Run type checks, automated tests, production builds and available Windows packaging checks.

10. Edit a legacy toolbox's name, descriptive location, parent, optional type and bin/compartment label. Save, reopen and restart; verify current paths update for all descendants, Search Inventory and component links, with unchanged stock quantities and stable IDs. Verify cancel and invalid parent rejection.
11. Build disposable test stock matching the search example. Search 10F and 10 F; confirm exact results show both current storage locations and a known total of seven pieces. Include both 10 µF and 10 mF items and verify they are excluded from the exact 10 F total. Check µ/μ/u normalization, ambiguous results, unknown quantities, moving stock and opening the exact variant and location from the results.
12. Copy the AI prompt and verify it contains the current real schema, valid JSON example, generation instructions and no unresolved technical placeholders or private data. Import the example in a disposable workspace by file and pasted JSON, create missing nested toolboxes/categories, Single and Multiple records and variant stock automatically, and verify the 10 F search immediately reports the correct locations. Test an import of thousands of rows. Check price basis, null and zero, ambiguous names, repeated files, additive vs counted-stock decisions, invalid JSON, canceled import, rollback, conflict handling, and persistence across restart. Verify no duplicate inventory, finance expenses or unintended note copies. Confirm safe post-import editing of all fields.

13. Run the project allocation acceptance tests in Section 6C across the existing project UI, inventory search, both persistence paths and prior-version migration. Verify quantity accounting, exact locations, project attribution, concurrent edits, returns and reconciliation.

## 10. Completion report

Continue implementing until the functional requirements are addressed. Provide a short explanation of the root cause of the version 2.10.8 edit problem based on real evidence, the fix, changed files, schema migrations, workflows, working search behavior, toolbox editing, project allocation and quantity reconciliation, import format/version, Copy AI Prompt location and actual test results. List failures or items that could not be verified on the current execution environment. If Windows testing is unavailable, specify which desktop verification remains. Do not claim that a function works simply because its button or mockup exists.

