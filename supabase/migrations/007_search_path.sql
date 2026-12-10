-- Fija el search_path de funciones auxiliares (aviso de seguridad de Supabase).
alter function public.payment_by_method(payments) set search_path = public;
alter function public.venues_club_check() set search_path = public;
alter function public.occupancy_discount(table_occupancies, numeric) set search_path = public;
alter function public.normalize_ar_phone(text) set search_path = public;
