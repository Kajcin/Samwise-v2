-- The built-in plant catalog (user_id null) and its care rules, as they stood in the old
-- app after all its migrations. The plant ids are kept, so imported plantings, tasks and
-- photos still point at the right plants.

insert into plants_catalog
  (id, name, name_cs, species, sun_requirements, watering_frequency_days, notes, notes_cs,
   source_url, life_cycle, growth_form, uses, flowering_months, harvest_months)
values
  ('a0000000-0000-0000-0000-000000000001', 'Tomato', 'Rajče', 'Solanum lycopersicum', 'full_sun', 2, 'Stake or cage as it grows.', 'Během růstu vyvazujte ke kolíku nebo opoře.', NULL, 'annual', 'herbaceous', '{vegetable}', '{6,7,8}', '{7,8,9,10}'),
  ('a0000000-0000-0000-0000-000000000002', 'Basil', 'Bazalka', 'Ocimum basilicum', 'full_sun', 2, 'Pinch flowers to keep leaves tender.', 'Odštipujte květy, aby listy zůstaly jemné.', NULL, 'annual', 'herbaceous', '{herb}', '{7,8,9}', '{6,7,8,9}'),
  ('a0000000-0000-0000-0000-000000000003', 'Lettuce', 'Salát', 'Lactuca sativa', 'partial_shade', 1, 'Bolts in high heat.', 'Ve velkém horku vybíhá do květu.', NULL, 'annual', 'herbaceous', '{vegetable}', '{}', '{5,6,7,8,9}'),
  ('a0000000-0000-0000-0000-000000000004', 'Carrot', 'Mrkev', 'Daucus carota', 'full_sun', 3, 'Thin seedlings early.', 'Semenáčky včas protrhejte.', NULL, 'annual', 'herbaceous', '{vegetable}', '{}', '{7,8,9,10}'),
  ('a0000000-0000-0000-0000-000000000005', 'Pepper', 'Paprika', 'Capsicum annuum', 'full_sun', 3, 'Slow to establish after transplant.', 'Po přesazení pomalu zakořeňuje.', NULL, 'annual', 'herbaceous', '{vegetable}', '{6,7,8}', '{7,8,9,10}'),
  ('a0000000-0000-0000-0000-000000000006', 'Marigold', 'Aksamitník', 'Tagetes', 'full_sun', 4, 'Companion plant, deters pests.', 'Doprovodná rostlina, odpuzuje škůdce.', NULL, 'annual', 'herbaceous', '{ornamental}', '{6,7,8,9,10}', '{}'),
  ('a0000000-0000-0000-0000-000000000007', 'Zucchini', 'Cuketa', 'Cucurbita pepo', 'full_sun', 2, 'Needs a lot of space.', 'Potřebuje hodně místa.', NULL, 'annual', 'herbaceous', '{vegetable}', '{6,7,8}', '{7,8,9}'),
  ('a0000000-0000-0000-0000-000000000008', 'Spinach', 'Špenát', 'Spinacia oleracea', 'partial_shade', 2, 'Prefers cool weather.', 'Daří se mu v chladnějším počasí.', NULL, 'annual', 'herbaceous', '{vegetable}', '{}', '{4,5,6,9,10}');

insert into care_rules
  (id, plant_id, task_type, timing_type, offset_days, recurrence_days, notes, notes_cs,
   month, month_part, months, season)
values
  ('98e7214a-ecbe-430b-8158-ca7f330e48ba', 'a0000000-0000-0000-0000-000000000001', 'fertilize', 'recurring', NULL, 14, NULL, NULL, NULL, NULL, '{}', NULL),
  ('2f43ed15-1423-40f3-9f03-c01da9db6ee8', 'a0000000-0000-0000-0000-000000000001', 'harvest', 'offset_from_planting', 75, NULL, NULL, NULL, NULL, NULL, '{}', NULL),
  ('8a8e8734-b78a-415f-ba1d-fd23785a671d', 'a0000000-0000-0000-0000-000000000001', 'seed_start', 'offset_from_planting', 0, NULL, NULL, NULL, NULL, NULL, '{}', NULL),
  ('93adaf02-71d7-4667-a5ac-701dc218b9ba', 'a0000000-0000-0000-0000-000000000001', 'transplant', 'offset_from_planting', 21, NULL, 'After last frost.', 'Po posledních mrazech.', NULL, NULL, '{}', NULL),
  ('3c94e81e-0f91-4dba-ba64-1ac4cc4ed702', 'a0000000-0000-0000-0000-000000000002', 'harvest', 'offset_from_planting', 60, NULL, NULL, NULL, NULL, NULL, '{}', NULL),
  ('fa63dbf8-90d4-4e37-851b-9c8230c013d4', 'a0000000-0000-0000-0000-000000000002', 'prune', 'recurring', NULL, 10, 'Pinch tops to encourage bushing.', 'Zaštipujte vrcholky, aby se rostlina víc větvila.', NULL, NULL, '{}', NULL),
  ('48a68f82-49c0-4a1a-8d6d-2514563c6dbf', 'a0000000-0000-0000-0000-000000000002', 'seed_start', 'offset_from_planting', 0, NULL, NULL, NULL, NULL, NULL, '{}', NULL),
  ('a7f59069-1f6e-468b-8b71-b974196a3659', 'a0000000-0000-0000-0000-000000000003', 'harvest', 'offset_from_planting', 45, NULL, NULL, NULL, NULL, NULL, '{}', NULL),
  ('92b1de55-91a3-4d36-9d4a-a407d800deab', 'a0000000-0000-0000-0000-000000000003', 'seed_start', 'offset_from_planting', 0, NULL, NULL, NULL, NULL, NULL, '{}', NULL),
  ('8f0b0a99-eb49-4d78-8220-088e9c1f242d', 'a0000000-0000-0000-0000-000000000004', 'harvest', 'offset_from_planting', 70, NULL, NULL, NULL, NULL, NULL, '{}', NULL),
  ('883c33f1-0c49-4a39-b154-ea36fd673737', 'a0000000-0000-0000-0000-000000000004', 'seed_start', 'offset_from_planting', 0, NULL, NULL, NULL, NULL, NULL, '{}', NULL),
  ('7c7ce155-2e3b-4c2e-bda5-6235c806375c', 'a0000000-0000-0000-0000-000000000005', 'fertilize', 'recurring', NULL, 21, NULL, NULL, NULL, NULL, '{}', NULL),
  ('132c8a33-7188-4946-8066-eee37264a0ce', 'a0000000-0000-0000-0000-000000000005', 'harvest', 'offset_from_planting', 80, NULL, NULL, NULL, NULL, NULL, '{}', NULL),
  ('e2b24a2c-37c2-428b-b316-408f284642de', 'a0000000-0000-0000-0000-000000000005', 'seed_start', 'offset_from_planting', 0, NULL, NULL, NULL, NULL, NULL, '{}', NULL),
  ('7038876f-6c45-4c93-9628-80f051b26484', 'a0000000-0000-0000-0000-000000000005', 'transplant', 'offset_from_planting', 28, NULL, 'After last frost.', 'Po posledních mrazech.', NULL, NULL, '{}', NULL),
  ('648e944e-f919-42c6-a4cf-0c8d19ced3c9', 'a0000000-0000-0000-0000-000000000006', 'deadhead', 'recurring', NULL, 7, 'Pinch off faded flowers so it keeps blooming.', 'Odštípněte odkvetlé květy, ať kvete dál.', NULL, NULL, '{}', 'flowering'),
  ('d4d8b382-4ae7-4b8e-a2eb-69726da38a7d', 'a0000000-0000-0000-0000-000000000006', 'seed_start', 'offset_from_planting', 0, NULL, NULL, NULL, NULL, NULL, '{}', NULL),
  ('85923cd1-0935-4380-8432-ae09b2f1ca79', 'a0000000-0000-0000-0000-000000000007', 'fertilize', 'recurring', NULL, 21, NULL, NULL, NULL, NULL, '{}', NULL),
  ('710496d2-b741-48bb-9fcb-9e69583952b5', 'a0000000-0000-0000-0000-000000000007', 'harvest', 'offset_from_planting', 50, NULL, NULL, NULL, NULL, NULL, '{}', NULL),
  ('5d685a88-e24e-4f6b-bcfb-a97e78147c88', 'a0000000-0000-0000-0000-000000000007', 'seed_start', 'offset_from_planting', 0, NULL, NULL, NULL, NULL, NULL, '{}', NULL),
  ('02fa7bc5-a681-481f-a914-f0ffe23f7f13', 'a0000000-0000-0000-0000-000000000008', 'harvest', 'offset_from_planting', 40, NULL, NULL, NULL, NULL, NULL, '{}', NULL),
  ('bec62f6e-723b-4f07-a495-9d01b517ff68', 'a0000000-0000-0000-0000-000000000008', 'seed_start', 'offset_from_planting', 0, NULL, NULL, NULL, NULL, NULL, '{}', NULL);
