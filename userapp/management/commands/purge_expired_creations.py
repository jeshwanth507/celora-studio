from django.core.management.base import BaseCommand
from userapp.views import purge_expired_cloud_creations


class Command(BaseCommand):
    help = "Purge expired 7-day Celora creations from local disk, Supabase Storage, and DB."

    def handle(self, *args, **options):
        count = purge_expired_cloud_creations()
        self.stdout.write(self.style.SUCCESS(f"Purged {count} expired creation record(s)."))
