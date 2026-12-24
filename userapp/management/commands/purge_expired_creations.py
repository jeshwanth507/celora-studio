from django.core.management.base import BaseCommand
from userapp.views import purge_expired_cloud_creations


class Command(BaseCommand):
    help = "Purge expired ConversionJobs and Supabase Storage objects beyond retention days (default 7d)."

    def add_arguments(self, parser):
        parser.add_argument(
            "--days",
            type=int,
            default=None,
            help="Override retention window in days (defaults to CELORA_CREATIONS_RETENTION_DAYS).",
        )

    def handle(self, *args, **options):
        count = purge_expired_cloud_creations(days=options.get("days"))
        self.stdout.write(self.style.SUCCESS(f"Purged {count} expired creation(s)."))
