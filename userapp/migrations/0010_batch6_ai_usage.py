# Batch 6: accurate AI quota reservations for every AI endpoint.

from django.conf import settings
from django.db import migrations, models
import django.db.models.deletion


class Migration(migrations.Migration):

    dependencies = [
        ("userapp", "0009_batch4_product_features"),
    ]

    operations = [
        migrations.CreateModel(
            name="AiUsageEvent",
            fields=[
                ("id", models.BigAutoField(auto_created=True, primary_key=True, serialize=False, verbose_name="ID")),
                ("kind", models.CharField(db_index=True, max_length=40)),
                ("status", models.CharField(choices=[("reserved", "Reserved"), ("completed", "Completed"), ("failed", "Failed")], db_index=True, default="reserved", max_length=16)),
                ("job_id", models.CharField(blank=True, db_index=True, default="", max_length=32)),
                ("timezone_name", models.CharField(blank=True, default="", max_length=64)),
                ("created_at", models.DateTimeField(auto_now_add=True, db_index=True)),
                ("completed_at", models.DateTimeField(blank=True, null=True)),
                ("user", models.ForeignKey(on_delete=django.db.models.deletion.CASCADE, related_name="ai_usage_events", to=settings.AUTH_USER_MODEL)),
            ],
            options={
                "db_table": "ai_usage_events",
                "indexes": [
                    models.Index(fields=["user", "created_at"], name="ai_usage_user_created_idx"),
                    models.Index(fields=["user", "status", "created_at"], name="ai_usage_user_status_idx"),
                ],
            },
        ),
    ]
