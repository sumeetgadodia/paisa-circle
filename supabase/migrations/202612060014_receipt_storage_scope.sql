drop policy "read member receipts" on storage.objects;
drop policy "upload own receipts" on storage.objects;
create policy "read member receipts" on storage.objects for select to authenticated using(
 bucket_id='receipts' and exists(select 1 from public.entities e where e.id::text=(storage.foldername(objects.name))[1] and public.is_entity_member(e.id))
);
create policy "upload own receipts" on storage.objects for insert to authenticated with check(
 bucket_id='receipts' and (storage.foldername(objects.name))[2]=auth.uid()::text and exists(select 1 from public.entities e where e.id::text=(storage.foldername(objects.name))[1] and public.can_record(e.id))
);
