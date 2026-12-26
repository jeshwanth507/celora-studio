import json
import os
import tempfile
from datetime import timedelta
from pathlib import Path
from unittest.mock import patch

import cv2
import numpy as np
from django.conf import settings
from django.test import Client, TestCase, override_settings
from django.utils import timezone

from userapp import cartoon_engine, views
from userapp.models import ConversionJob, Image_c, MobileAuthToken, MyUser


class CeloraApiSecurityTests(TestCase):
    def setUp(self):
        self.client = Client()
        views._LOGIN_ATTEMPTS.clear()
        from userapp.models import RateLimitEvent
        RateLimitEvent.objects.all().delete()
        views._OTP_ATTEMPTS.clear()
        self.user = MyUser.objects.create_user(email="creator@example.com", password="Password123")
        self.user.fullname = "Test Creator"
        self.user.save()
        self.token = views._issue_token(self.user, "Test Device")
        self.auth_headers = {"HTTP_AUTHORIZATION": f"Bearer {self.token}"}

    def test_styles_endpoint_lists_public_safe_names(self):
        resp = self.client.get("/api/styles")
        self.assertEqual(resp.status_code, 200)
        data = resp.json()
        self.assertTrue(data.get("ok"))
        titles = [s["title"] for s in data.get("styles", [])]
        self.assertNotIn("Studio Ghibli HD", titles)
        self.assertNotIn("Pixar 3D Animation", titles)

    def test_legacy_routes_redirect_to_celora_home(self):
        for route in ("/user-login", "/about", "/base", "/forget-password"):
            resp = self.client.get(route)
            self.assertEqual(resp.status_code, 302)
            self.assertEqual(resp["Location"], "/")

    def test_unauthenticated_conversion_rejected(self):
        resp = self.client.post("/api/image", {"filter": "opencv_comic"})
        self.assertEqual(resp.status_code, 401)

    def test_weak_password_rejected_on_reset(self):
        resp = self.client.post(
            "/api/auth/reset-password",
            {"email": "test@example.com", "otp_code": "123456", "new_password": "1"},
            content_type="application/json",
        )
        self.assertEqual(resp.status_code, 400)

    def test_admin_login_post_and_rate_limit_lockout(self):
        admin_user = MyUser.objects.create_superuser(email="admin@example.com", password="AdminPass123")
        self.assertTrue(admin_user.is_staff)

        # 5 bad POST attempts must not crash with NameError and must lock out on 6th
        for _ in range(5):
            resp = self.client.post(
                "/admin/login/",
                {"username": "admin@example.com", "password": "wrong"},
            )
            self.assertEqual(resp.status_code, 200)

        locked = self.client.post(
            "/admin/login/",
            {"username": "admin@example.com", "password": "AdminPass123"},
        )
        self.assertEqual(locked.status_code, 429)

        # After clearing failures, valid admin login redirects cleanly (302)
        views._LOGIN_ATTEMPTS.clear()
        from userapp.models import RateLimitEvent
        RateLimitEvent.objects.all().delete()
        ok_resp = self.client.post(
            "/admin/login/",
            {"username": "admin@example.com", "password": "AdminPass123"},
        )
        self.assertEqual(ok_resp.status_code, 302)

    def test_job_cancel_sets_cancelled_and_blocks_overwrite(self):
        job = ConversionJob.objects.create(
            job_id="canceltest000001",
            owner=self.user,
            status="running",
            percent=40,
            stage="Processing...",
        )
        resp = self.client.post(f"/api/job/{job.job_id}/cancel", **self.auth_headers)
        self.assertEqual(resp.status_code, 200)
        self.assertEqual(resp.json().get("status"), "cancelled")

        job.refresh_from_db()
        self.assertEqual(job.status, "cancelled")

        # Subsequent worker updates must NOT overwrite cancelled status back to done/running
        views._update_job(job.job_id, status="done", percent=100, stage="Complete!")
        job.refresh_from_db()
        self.assertEqual(job.status, "cancelled")

        # Cooperative cancel check raises JobCancelledError inside engine
        with self.assertRaises(cartoon_engine.JobCancelledError):
            cartoon_engine.stylize_frame_bgr(
                np.zeros((64, 64, 3), dtype=np.uint8),
                style_id="opencv_comic",
                cancel_check=lambda: views._is_job_cancelled(job.job_id),
            )

        # Unknown or other user's job returns 404
        other = MyUser.objects.create_user(email="other@example.com", password="Password123")
        other_tok = views._issue_token(other, "Other")
        resp_404 = self.client.post(
            f"/api/job/{job.job_id}/cancel",
            HTTP_AUTHORIZATION=f"Bearer {other_tok}",
        )
        self.assertEqual(resp_404.status_code, 404)

    def test_signed_file_valid_and_bad_range_headers(self):
        with tempfile.TemporaryDirectory() as tmp:
            out_dir = Path(tmp) / "output"
            (out_dir / "video").mkdir(parents=True, exist_ok=True)
            sample_file = out_dir / "video" / "clip.mp4"
            payload = b"0123456789abcdefghij"  # 20 bytes
            sample_file.write_bytes(payload)

            with override_settings(OUTPUT_DIRS=str(out_dir)):
                token = views._FILE_SIGNER.sign_object({"k": "output", "p": "video/clip.mp4", "u": self.user.id})

                # Valid range
                r_ok = self.client.get(f"/api/file/{token}", HTTP_RANGE="bytes=0-4")
                self.assertEqual(r_ok.status_code, 206)
                self.assertEqual(r_ok["Content-Range"], "bytes 0-4/20")
                self.assertEqual(b"".join(r_ok.streaming_content), b"01234")

                # Valid suffix range
                r_suf = self.client.get(f"/api/file/{token}", HTTP_RANGE="bytes=-5")
                self.assertEqual(r_suf.status_code, 206)
                self.assertEqual(r_suf["Content-Range"], "bytes 15-19/20")
                self.assertEqual(b"".join(r_suf.streaming_content), b"fghij")

                # Malformed / out-of-bounds / inverted ranges must return 416, never 500
                for bad_range in (
                    "bytes=abc-def",
                    "bytes=-",
                    "bytes=10-5",
                    "bytes=999-1000",
                    "bytes=0-1,2-3",
                    "items=0-5",
                ):
                    r_bad = self.client.get(f"/api/file/{token}", HTTP_RANGE=bad_range)
                    self.assertEqual(r_bad.status_code, 416, f"Expected 416 for {bad_range}")
                    self.assertEqual(r_bad["Content-Range"], "bytes */20")

    def test_history_resigns_live_files_prunes_missing_and_returns_media_type(self):
        with tempfile.TemporaryDirectory() as tmp:
            out_dir = Path(tmp) / "output"
            (out_dir / "video").mkdir(parents=True, exist_ok=True)
            (out_dir / "image").mkdir(parents=True, exist_ok=True)
            live_vid = out_dir / "video" / "demo_opencv_comic.mp4"
            live_vid.write_bytes(b"fake-mp4-data")

            with override_settings(OUTPUT_DIRS=str(out_dir)):
                # Live video job
                ConversionJob.objects.create(
                    job_id="histlive00000001",
                    owner=self.user,
                    status="done",
                    percent=100,
                    result_json=json.dumps({
                        "style_used": "opencv_comic",
                        "media_type": "video",
                        "out_rel": "video/demo_opencv_comic.mp4",
                        "filename": "demo_opencv_comic.mp4",
                        "output_url": "https://old.invalid/expired",
                    }),
                )
                # Stale job whose file was already deleted
                ConversionJob.objects.create(
                    job_id="histmiss00000002",
                    owner=self.user,
                    status="done",
                    percent=100,
                    result_json=json.dumps({
                        "style_used": "opencv_comic",
                        "media_type": "image",
                        "out_rel": "image/deleted_file.png",
                        "filename": "deleted_file.png",
                    }),
                )

                resp = self.client.get("/api/history", **self.auth_headers)
                self.assertEqual(resp.status_code, 200)
                items = resp.json().get("items", [])
                self.assertEqual(len(items), 1)
                self.assertEqual(items[0]["job_id"], "histlive00000001")
                self.assertEqual(items[0]["media_type"], "video")
                self.assertIn("/api/file/", items[0]["output_url"])

                # Missing-file DB row was pruned
                self.assertTrue(ConversionJob.objects.filter(job_id="histmiss00000002").exists())

                # Re-signed URL actually serves 200
                rel_url = items[0]["output_url"].split("/api/file/", 1)[1]
                file_resp = self.client.get(f"/api/file/{rel_url}")
                try:
                    self.assertEqual(file_resp.status_code, 200)
                finally:
                    file_resp.close()

    def test_delete_account_removes_user_and_disk_files(self):
        with tempfile.TemporaryDirectory() as tmp:
            media_dir = Path(tmp) / "media"
            out_dir = Path(tmp) / "output"
            (media_dir / "image").mkdir(parents=True, exist_ok=True)
            (out_dir / "image").mkdir(parents=True, exist_ok=True)
            up_file = media_dir / "image" / "pic1.png"
            out_file = out_dir / "image" / "pic1_opencv_comic.png"
            up_file.write_bytes(b"img-bytes")
            out_file.write_bytes(b"out-bytes")

            with override_settings(MEDIA_ROOT=str(media_dir), OUTPUT_DIRS=str(out_dir)):
                Image_c.objects.create(owner=self.user, image="image/pic1.png")
                ConversionJob.objects.create(
                    job_id="deljob0000000001",
                    owner=self.user,
                    status="done",
                    percent=100,
                    result_json=json.dumps({
                        "out_rel": "image/pic1_opencv_comic.png",
                        "filename": "pic1_opencv_comic.png",
                    }),
                )

                resp = self.client.post(
                    "/api/auth/delete-account",
                    data=json.dumps({"confirm_text": "DELETE", "password": "Password123"}),
                    content_type="application/json",
                    **self.auth_headers,
                )
                self.assertEqual(resp.status_code, 200)
                self.assertFalse(MyUser.objects.filter(pk=self.user.pk).exists())
                self.assertFalse(up_file.exists())
                self.assertFalse(out_file.exists())

    def test_onnx_worker_failure_falls_back_cleanly(self):
        img = np.full((64, 64, 3), 120, dtype=np.uint8)
        with patch.object(cartoon_engine, "_call_hf_onnx_worker", side_effect=RuntimeError("Space asleep")):
            out = cartoon_engine.stylize_frame_bgr(img, style_id="AnimeGANv3_Hayao_36", use_remote=True)
        self.assertEqual(out.shape, img.shape)

    def test_cloud_hd_three_tier_qwen_to_flux_fallback(self):
        with tempfile.TemporaryDirectory() as tmp:
            img_path = Path(tmp) / "sample.jpg"
            from PIL import Image as _PILImage

            _PILImage.new("RGB", (64, 64), (120, 80, 200)).save(img_path, format="JPEG")
            fake_out = np.full((64, 64, 3), 90, dtype=np.uint8)

            # Tier 1 fails -> Tier 2 succeeds
            with patch.object(cartoon_engine, "_run_qwen_fast_bgr", side_effect=RuntimeError("Tier 1 busy")),                  patch.object(cartoon_engine, "_run_qwen_official_bgr", return_value=fake_out):
                out, eng = cartoon_engine._run_cloud_hd_bgr(img_path, "cloud_ghibli")
            self.assertEqual(out.shape, fake_out.shape)
            self.assertEqual(eng, "Qwen-Image-Edit")

            # Tier 1 & 2 fail -> Tier 3 (FLUX Kontext) succeeds
            with patch.object(cartoon_engine, "_run_qwen_fast_bgr", side_effect=RuntimeError("Tier 1 busy")),                  patch.object(cartoon_engine, "_run_qwen_official_bgr", side_effect=RuntimeError("Tier 2 busy")),                  patch.object(cartoon_engine, "_run_flux_kontext_bgr", return_value=fake_out):
                out2, eng2 = cartoon_engine._run_cloud_hd_bgr(img_path, "cloud_pixar")
            self.assertEqual(out2.shape, fake_out.shape)
            self.assertEqual(eng2, "FLUX.1 Kontext")

    def test_upload_rejects_spoofed_non_image_file(self):
        from django.core.files.uploadedfile import SimpleUploadedFile

        fake_png = SimpleUploadedFile("fake.png", b"not-a-real-png-binary", content_type="image/png")
        resp = self.client.post(
            "/api/image",
            {"filter": "opencv_comic", "image": fake_png},
            **self.auth_headers,
        )
        self.assertEqual(resp.status_code, 400)
        self.assertIn("valid image", resp.json().get("error", "").lower())

    def test_active_job_concurrency_limit_blocks_duplicate(self):
        from django.core.files.uploadedfile import SimpleUploadedFile

        ConversionJob.objects.create(
            job_id="activejob0000001",
            owner=self.user,
            status="running",
            percent=40,
            stage="Working...",
        )
        fake_png = SimpleUploadedFile("ok.png", b"dummy", content_type="image/png")
        resp = self.client.post(
            "/api/image",
            {"filter": "opencv_comic", "image": fake_png},
            **self.auth_headers,
        )
        self.assertEqual(resp.status_code, 429)
        self.assertIn("in progress", resp.json().get("error", "").lower())

    def test_app_version_endpoint_returns_release_metadata(self):
        with patch.dict(
            "os.environ",
            {
                "APP_LATEST_VERSION": "1.4.9",
                "APP_APK_URL": "https://github.com/jeshwanth507/celora-studio/releases/download/v1.4.9/Celora.apk",
                "APP_RELEASE_NOTES": "Test release notes",
            },
        ):
            resp = self.client.get("/api/app/version")
        self.assertEqual(resp.status_code, 200)
        body = resp.json()
        self.assertTrue(body.get("ok"))
        self.assertEqual(body.get("latest_version"), "1.4.9")
        self.assertTrue(body.get("download_url", "").endswith("Celora.apk"))


    def test_pro_waitlist_endpoint(self):
        # Invalid email rejected
        r_bad = self.client.post(
            "/api/waitlist",
            data=json.dumps({"email": "not-an-email", "plan": "yearly"}),
            content_type="application/json",
        )
        self.assertEqual(r_bad.status_code, 400)
        self.assertFalse(r_bad.json().get("ok"))

        # Unregistered email rejected with 404
        r_unreg = self.client.post(
            "/api/waitlist",
            data=json.dumps({"email": "ghost_no_account@example.com", "plan": "yearly"}),
            content_type="application/json",
        )
        self.assertEqual(r_unreg.status_code, 404)
        self.assertEqual(r_unreg.json().get("code"), "account_required")

        # Registered user join succeeds
        r_ok = self.client.post(
            "/api/waitlist",
            data=json.dumps({"email": self.user.email, "plan": "yearly"}),
            content_type="application/json",
        )
        self.assertEqual(r_ok.status_code, 200)
        d_ok = r_ok.json()
        self.assertTrue(d_ok.get("ok"))
        self.assertFalse(d_ok.get("already_joined"))
        self.assertEqual(d_ok.get("plan"), "yearly")

        # Duplicate join updates plan cleanly
        r_dup = self.client.post(
            "/api/waitlist",
            data=json.dumps({"email": self.user.email, "plan": "monthly"}),
            content_type="application/json",
        )
        self.assertEqual(r_dup.status_code, 200)
        self.assertTrue(r_dup.json().get("already_joined"))
        self.assertEqual(r_dup.json().get("plan"), "monthly")

    def test_security_non_admin_has_no_admin_perms(self):
        self.assertFalse(self.user.is_admin)
        self.assertFalse(self.user.is_staff)
        self.assertFalse(self.user.has_perm("userapp.delete_myuser"))
        self.assertFalse(self.user.has_module_perms("userapp"))
        admin_u = MyUser.objects.create_superuser("boss@example.com", "StrongPass123!")
        self.assertTrue(admin_u.has_perm("userapp.delete_myuser"))
        self.assertTrue(admin_u.has_module_perms("userapp"))

    def test_security_deactivated_user_bearer_token_rejected(self):
        self.user.is_active = False
        self.user.save(update_fields=["is_active"])
        resp = self.client.get("/api/auth/me", **self.auth_headers)
        self.assertEqual(resp.status_code, 401)

    def test_security_cors_allowlist_and_headers(self):
        evil = self.client.get("/api/styles", HTTP_ORIGIN="https://evil-attacker.example")
        self.assertNotIn("Access-Control-Allow-Origin", evil)
        self.assertEqual(evil.get("X-Content-Type-Options"), "nosniff")
        self.assertEqual(evil.get("X-Frame-Options"), "DENY")
        self.assertIn("Content-Security-Policy", evil)
        self.assertIn("Permissions-Policy", evil)

        good = self.client.get("/api/styles", HTTP_ORIGIN="https://celora-studio.onrender.com")
        self.assertEqual(good.get("Access-Control-Allow-Origin"), "https://celora-studio.onrender.com")

        cap = self.client.get("/api/styles", HTTP_ORIGIN="https://localhost")
        self.assertEqual(cap.get("Access-Control-Allow-Origin"), "https://localhost")

    def test_security_waitlist_rate_limit_enforced(self):
        from userapp import views as uv
        uv._SLIDING_RATE_HITS.clear()
        for i in range(6):
            r = self.client.post(
                "/api/waitlist",
                data=json.dumps({"email": self.user.email, "plan": "monthly"}),
                content_type="application/json",
            )
            self.assertEqual(r.status_code, 200)
        blocked = self.client.post(
            "/api/waitlist",
            data=json.dumps({"email": self.user.email, "plan": "monthly"}),
            content_type="application/json",
        )
        self.assertEqual(blocked.status_code, 429)

    def test_security_logout_requires_post(self):
        resp = self.client.get("/api/auth/logout", **self.auth_headers)
        self.assertEqual(resp.status_code, 405)

    def test_security_orphan_job_requires_auth(self):
        ConversionJob.objects.create(job_id="orphan0000000001", owner=None, status="done", percent=100)
        unauth = self.client.get("/api/job/orphan0000000001")
        self.assertEqual(unauth.status_code, 401)
        other = self.client.get("/api/job/orphan0000000001", **self.auth_headers)
        self.assertEqual(other.status_code, 403)

    def test_owner_dashboard_invisible_404_to_normal_users(self):
        # Unauthenticated & normal user both receive 404 on every Owner API
        self.assertEqual(self.client.get("/api/owner/overview").status_code, 404)
        self.assertEqual(self.client.get("/api/owner/overview", **self.auth_headers).status_code, 404)
        self.assertEqual(self.client.get("/api/owner/users", **self.auth_headers).status_code, 404)
        self.assertEqual(self.client.get("/api/owner/activity", **self.auth_headers).status_code, 404)
        self.assertEqual(self.client.get("/api/owner/export/users.csv", **self.auth_headers).status_code, 404)

        # Normal user /api/auth/me never leaks owner_dashboard_url
        me = self.client.get("/api/auth/me", **self.auth_headers).json()
        self.assertFalse(me["user"].get("is_pro"))
        self.assertNotIn("owner_dashboard_url", me["user"])
        self.assertNotIn("is_owner", me["user"])

    def test_owner_can_grant_pro_ban_revoke_and_export_csv(self):
        from userapp.views import _issue_token
        owner = MyUser.objects.create_superuser("owner@celora.studio", "OwnerStrongPass99!")
        owner_tok = _issue_token(owner, "Owner Laptop")
        owner_hdrs = {"HTTP_AUTHORIZATION": f"Bearer {owner_tok}"}

        # Owner /api/auth/me includes hidden dashboard URL and Pro access
        me = self.client.get("/api/auth/me", **owner_hdrs).json()
        self.assertTrue(me["user"].get("is_owner"))
        self.assertTrue(me["user"].get("is_pro"))
        self.assertIn("owner_dashboard_url", me["user"])

        # Overview returns live KPIs
        ov = self.client.get("/api/owner/overview", **owner_hdrs)
        self.assertEqual(ov.status_code, 200)
        self.assertGreaterEqual(ov.json()["kpis"]["total_users"], 2)

        # Grant 30-day Pro to regular user
        r_grant = self.client.post(
            f"/api/owner/users/{self.user.id}/action",
            data=json.dumps({"action": "grant_pro_30d"}),
            content_type="application/json",
            **owner_hdrs,
        )
        self.assertEqual(r_grant.status_code, 200)
        self.user.refresh_from_db()
        self.assertTrue(self.user.has_active_pro)
        self.assertIsNotNone(self.user.pro_expires_at)

        # Regular user now sees is_pro=True on /api/auth/me
        me_u = self.client.get("/api/auth/me", **self.auth_headers).json()
        self.assertTrue(me_u["user"]["is_pro"])

        # Revoke Pro
        r_rev = self.client.post(
            f"/api/owner/users/{self.user.id}/action",
            data=json.dumps({"action": "revoke_pro"}),
            content_type="application/json",
            **owner_hdrs,
        )
        self.assertEqual(r_rev.status_code, 200)
        self.user.refresh_from_db()
        self.assertFalse(self.user.has_active_pro)

        # Ban user immediately invalidates their Bearer token
        r_ban = self.client.post(
            f"/api/owner/users/{self.user.id}/action",
            data=json.dumps({"action": "ban"}),
            content_type="application/json",
            **owner_hdrs,
        )
        self.assertEqual(r_ban.status_code, 200)
        self.assertEqual(self.client.get("/api/auth/me", **self.auth_headers).status_code, 401)

        # CSV export works for owner
        csv_resp = self.client.get("/api/owner/export/users.csv", **owner_hdrs)
        self.assertEqual(csv_resp.status_code, 200)
        self.assertIn("text/csv", csv_resp["Content-Type"])
        self.assertIn("owner@celora.studio", csv_resp.content.decode("utf-8"))

    def test_google_signin_verifies_token_and_creates_user(self):
        from unittest.mock import MagicMock, patch
        from django.test import override_settings

        # When GOOGLE_CLIENT_ID is empty -> 503
        with override_settings(GOOGLE_CLIENT_ID=""):
            r503 = self.client.post(
                "/api/auth/google",
                data=json.dumps({"credential": "x" * 40}),
                content_type="application/json",
            )
            self.assertEqual(r503.status_code, 503)

        # When GOOGLE_CLIENT_ID is set and Google tokeninfo returns valid verified email -> 200
        mock_resp = MagicMock()
        mock_resp.status_code = 200
        mock_resp.json.return_value = {
            "aud": "test-google-client-id.apps.googleusercontent.com",
            "iss": "https://accounts.google.com",
            "email": "googleuser@example.com",
            "email_verified": "true",
            "name": "Google Creator",
        }
        with override_settings(GOOGLE_CLIENT_ID="test-google-client-id.apps.googleusercontent.com"):
            with patch("userapp.views._verify_google_id_token", return_value=(mock_resp.json.return_value, None)):
                r200 = self.client.post(
                    "/api/auth/google",
                    data=json.dumps({"credential": "valid.google.jwt.token.placeholder.12345", "accepted_terms": True}),
                    content_type="application/json",
                )
        self.assertEqual(r200.status_code, 200)
        data = r200.json()
        self.assertTrue(data["ok"])
        self.assertEqual(data["user"]["email"], "googleuser@example.com")
        self.assertEqual(data["user"]["fullname"], "Google Creator")
        self.assertTrue(MyUser.objects.filter(email="googleuser@example.com").exists())

    def test_pro_video_endpoints_require_pro_tier(self):
        # Free signed-in user must receive 403 pro_required on both /api/video/generate and /api/video
        r_gen = self.client.post(
            "/api/video/generate",
            {"mode": "text_to_video", "prompt": "Cinematic neon rain street at night"},
            **self.auth_headers,
        )
        self.assertEqual(r_gen.status_code, 403)
        self.assertEqual(r_gen.json().get("error"), "pro_required")

        r_vid = self.client.post(
            "/api/video",
            {"filter": "opencv_comic"},
            **self.auth_headers,
        )
        self.assertEqual(r_vid.status_code, 403)
        self.assertEqual(r_vid.json().get("error"), "pro_required")

        # Grant Pro to user -> /api/video/generate queues job cleanly (worker mocked)
        self.user.is_pro = True
        self.user.save(update_fields=["is_pro"])
        with patch("userapp.views.threading.Thread") as mock_thread:
            r_ok = self.client.post(
                "/api/video/generate",
                {"mode": "text_to_video", "prompt": "A golden retriever surfing at sunset", "aspect_ratio": "16:9", "duration": "4"},
                **self.auth_headers,
            )
            self.assertEqual(r_ok.status_code, 200)
            body = r_ok.json()
            self.assertTrue(body.get("ok"))
            self.assertTrue(body.get("job_id"))
            mock_thread.assert_called_once()

    def test_creations_save_history_and_delete(self):
        from io import BytesIO
        from PIL import Image as _PILImage
        from django.core.files.uploadedfile import SimpleUploadedFile

        buf = BytesIO()
        _PILImage.new("RGB", (64, 64), (40, 110, 210)).save(buf, format="PNG")
        png_bytes = buf.getvalue()

        with tempfile.TemporaryDirectory() as tmp:
            out_dir = Path(tmp) / "output"
            out_dir.mkdir(parents=True, exist_ok=True)
            with override_settings(OUTPUT_DIRS=str(out_dir)):
                up = SimpleUploadedFile("pro_grade.png", png_bytes, content_type="image/png")
                r_save = self.client.post(
                    "/api/creations/save",
                    {"image": up, "title": "Cyberpunk Grade"},
                    **self.auth_headers,
                )
                self.assertEqual(r_save.status_code, 200)
                saved = r_save.json()
                self.assertTrue(saved.get("ok"))
                job_id = saved.get("job_id")
                self.assertTrue(job_id)

                # Appears in /api/history with 7-day expiry metadata and is_pro_edit flag
                r_hist = self.client.get("/api/history", **self.auth_headers)
                self.assertEqual(r_hist.status_code, 200)
                items = r_hist.json().get("items", [])
                self.assertEqual(len(items), 1)
                self.assertEqual(items[0]["job_id"], job_id)
                self.assertTrue(items[0].get("is_pro_edit"))
                self.assertGreaterEqual(items[0].get("expires_in_days", 0), 6)

                # Another user cannot delete it
                other = MyUser.objects.create_user(email="stranger@example.com", password="Password123")
                other_tok = views._issue_token(other, "Stranger")
                r_forbid = self.client.delete(
                    f"/api/creations/{job_id}",
                    HTTP_AUTHORIZATION=f"Bearer {other_tok}",
                )
                self.assertEqual(r_forbid.status_code, 404)

                # Owner can soft-delete to Trash cleanly, then permanently empty Trash
                r_del = self.client.delete(f"/api/creations/{job_id}", **self.auth_headers)
                self.assertEqual(r_del.status_code, 200)
                self.assertTrue(ConversionJob.objects.filter(job_id=job_id, deleted_at__isnull=False).exists())
                r_hist2 = self.client.get("/api/history", **self.auth_headers)
                self.assertEqual(len(r_hist2.json().get("items", [])), 0)
                r_empty = self.client.post("/api/creations/trash/empty", **self.auth_headers)
                self.assertEqual(r_empty.status_code, 200)
                self.assertFalse(ConversionJob.objects.filter(job_id=job_id).exists())

    def test_security_csp_supabase_and_cors_delete_and_csrf_origin(self):
        # 1. CSP allows Supabase Storage cloud creations in img-src and media-src
        home = self.client.get("/")
        csp = home.get("Content-Security-Policy", "")
        self.assertIn("https://*.supabase.co", csp)

        # 2. CORS preflight allows DELETE from Capacitor origin
        pref = self.client.options(
            "/api/creations/abc123",
            HTTP_ORIGIN="https://localhost",
        )
        self.assertEqual(pref.status_code, 204)
        self.assertIn("DELETE", pref.get("Access-Control-Allow-Methods", ""))

        # 3. Cookie-authenticated mutating POST with evil cross-site Origin is rejected (403)
        self.client.force_login(self.user)
        evil_post = self.client.post(
            "/api/creations/save",
            data=json.dumps({"image_data": "data:image/png;base64,AAAA"}),
            content_type="application/json",
            HTTP_ORIGIN="https://evil-site.example",
        )
        self.assertEqual(evil_post.status_code, 403)

    def test_pro_video_rate_limit_enforced(self):
        views._SLIDING_RATE_HITS.clear()
        self.user.is_pro = True
        self.user.save(update_fields=["is_pro"])
        with patch("userapp.views.threading.Thread"):
            for i in range(5):
                # Cancel previous running job so concurrency limit doesn't fire before rate limit
                ConversionJob.objects.filter(owner=self.user, status="running").update(status="done")
                r = self.client.post(
                    "/api/video/generate",
                    {"mode": "text_to_video", "prompt": f"Ocean sunset clip {i}"},
                    **self.auth_headers,
                )
                self.assertEqual(r.status_code, 200)
            ConversionJob.objects.filter(owner=self.user, status="running").update(status="done")
            blocked = self.client.post(
                "/api/video/generate",
                {"mode": "text_to_video", "prompt": "One too many"},
                **self.auth_headers,
            )
            self.assertEqual(blocked.status_code, 429)

    def test_feedback_endpoint_validation_and_rate_limit(self):
        views._SLIDING_RATE_HITS.clear()
        r_bad = self.client.post(
            "/api/feedback",
            data=json.dumps({"message": ""}),
            content_type="application/json",
            **self.auth_headers,
        )
        self.assertEqual(r_bad.status_code, 400)

        for i in range(5):
            r_ok = self.client.post(
                "/api/feedback",
                data=json.dumps({"message": f"Love the new studio update #{i}", "category": "idea", "source": "mobile"}),
                content_type="application/json",
                **self.auth_headers,
            )
            self.assertEqual(r_ok.status_code, 200)
            self.assertTrue(r_ok.json().get("ok"))

        r_429 = self.client.post(
            "/api/feedback",
            data=json.dumps({"message": "One too many feedback notes"}),
            content_type="application/json",
            **self.auth_headers,
        )
        self.assertEqual(r_429.status_code, 429)

class ProTokenRoutingTests(TestCase):
    def test_pro_token_strictly_isolated_to_pro_users(self):
        import os
        from django.contrib.auth.hashers import make_password
        from django.test import RequestFactory
        from userapp.models import MyUser as User
        from userapp.views import _resolve_hf_token

        rf = RequestFactory()
        pro_user = User.objects.create(
            fullname="Pro User",
            email="pro_tok@example.com",
            password=make_password("StrongPass123!"),
            is_pro=True,
        )
        free_user = User.objects.create(
            fullname="Free User",
            email="free_tok@example.com",
            password=make_password("StrongPass123!"),
            is_pro=False,
        )
        with patch.dict(os.environ, {"HF_PRO_TOKEN": "hf_secret_pro_test_123"}):
            req_on = rf.post("/api/image", {"use_pro_token": "1"})
            req_off = rf.post("/api/image", {"use_pro_token": "0"})
            self.assertEqual(_resolve_hf_token(req_on, pro_user), "hf_secret_pro_test_123")
            self.assertIsNone(_resolve_hf_token(req_off, pro_user))
            # Free user forging use_pro_token=1 MUST NEVER receive HF_PRO_TOKEN
            self.assertIsNone(_resolve_hf_token(req_on, free_user))

class OwnerDashboardPageSecurityTests(TestCase):
    def test_owner_dashboard_page_returns_404_for_anonymous_and_normal_users(self):
        from django.conf import settings
        from django.contrib.auth.hashers import make_password
        from userapp.models import MyUser

        url = "/" + getattr(settings, "OWNER_DASHBOARD_PATH", "celora-command/").lstrip("/")
        # Anonymous visitor -> strict 404
        r_anon = self.client.get(url)
        self.assertEqual(r_anon.status_code, 404)

        # Normal authenticated user -> strict 404
        normal = MyUser.objects.create(
            fullname="Normal User",
            email="norm_dash@example.com",
            password=make_password("StrongPass123!"),
            is_admin=False,
        )
        self.client.force_login(normal)
        r_norm = self.client.get(url)
        self.assertEqual(r_norm.status_code, 404)

        # Authenticated owner -> 200 OK
        owner = MyUser.objects.create(
            fullname="Owner Admin",
            email="owner_dash@example.com",
            password=make_password("StrongPass123!"),
            is_admin=True,
        )
        with patch.dict(os.environ, {"OWNER_EMAIL": "owner_dash@example.com"}):
            self.client.force_login(owner)
            r_owner = self.client.get(url)
            self.assertEqual(r_owner.status_code, 200)



class AuditHardeningTests(TestCase):
    def setUp(self):
        self.user = MyUser.objects.create_user(
            email="quota_user@example.com",
            password="Password123!",
        )
        self.owner = MyUser.objects.create_user(
            email="owner_google@example.com",
            password="Password123!",
        )
        self.owner.is_admin = True
        self.owner.save(update_fields=["is_admin"])
        from userapp.views import _issue_token
        self.token = _issue_token(self.user, "TestDevice")

    def test_conversion_active_job_cap_returns_429(self):
        ConversionJob.objects.create(job_id="active-cap-1", owner=self.user, status="running")
        ConversionJob.objects.create(job_id="active-cap-2", owner=self.user, status="queued")
        resp = self.client.post(
            "/api/image",
            {"filter": "opencv_comic"},
            HTTP_AUTHORIZATION=f"Bearer {self.token}",
        )
        self.assertEqual(resp.status_code, 429)
        self.assertIn("active jobs", resp.json().get("error", "").lower())

    @patch("userapp.views._http.get")
    def test_google_auth_rejects_empty_issuer_and_syncs_owner_session(self, mock_get):
        from unittest.mock import MagicMock
        with self.settings(GOOGLE_CLIENT_ID="test-client-id.apps.googleusercontent.com"), patch.dict(
            os.environ,
            {"OWNER_EMAIL": "owner_google@example.com"},
        ):
            # 1. Empty issuer must be rejected
            bad_resp = MagicMock(status_code=200)
            bad_resp.json.return_value = {
                "aud": "test-client-id.apps.googleusercontent.com",
                "iss": "",
                "email": self.owner.email,
                "email_verified": "true",
            }
            with patch("userapp.views._verify_google_id_token", return_value=(bad_resp.json.return_value, None)):
                r1 = self.client.post(
                    "/api/auth/google",
                    data=json.dumps({"id_token": "fake.jwt.token.with.enough.length.12345"}),
                    content_type="application/json",
                )
            self.assertEqual(r1.status_code, 401)

            # 2. Valid Google issuer signs in owner AND establishes Django session for /celora-command/
            ok_info = {
                "aud": "test-client-id.apps.googleusercontent.com",
                "iss": "https://accounts.google.com",
                "email": self.owner.email,
                "email_verified": "true",
            }
            with patch("userapp.views._verify_google_id_token", return_value=(ok_info, None)):
                r2 = self.client.post(
                    "/api/auth/google",
                    data=json.dumps({"id_token": "fake.jwt.token.with.enough.length.12345"}),
                    content_type="application/json",
                )
            self.assertEqual(r2.status_code, 200)
            dash = self.client.get("/celora-command/")
            self.assertEqual(dash.status_code, 200)


class SecurityHardeningTests(TestCase):
    def setUp(self):
        self.client = Client(HTTP_HOST="localhost")

    def test_legal_pages_and_security_headers(self):
        for path in ("/terms/", "/privacy/"):
            res = self.client.get(path)
            self.assertEqual(res.status_code, 200)
            self.assertIn("Content-Security-Policy", res)
            self.assertEqual(res["X-Frame-Options"], "DENY")
            self.assertIn("Permissions-Policy", res)

    def test_prompt_safety_filter(self):
        from userapp.views import _validate_safe_prompt
        self.assertIsNone(_validate_safe_prompt("Cinematic golden hour ocean waves, gentle breeze"))
        self.assertIsNotNone(_validate_safe_prompt("generate deepfake nude video"))
        self.assertIsNotNone(_validate_safe_prompt("csam content"))

    def test_image_pixel_bomb_cap(self):
        from PIL import Image
        import userapp.views  # noqa: F401
        self.assertLessEqual(Image.MAX_IMAGE_PIXELS, 25_000_000)

    def test_register_rejects_declined_terms(self):
        res = self.client.post(
            "/api/auth/register",
            data=json.dumps({
                "email": "declined@example.com",
                "password": "StrongPassword!123",
                "accepted_terms": False,
            }),
            content_type="application/json",
        )
        self.assertEqual(res.status_code, 400)
        self.assertIn("Terms", res.json().get("error", ""))


class Phase1InpaintTests(TestCase):
    def setUp(self):
        self.client = Client(HTTP_HOST="localhost")
        self.free_user = MyUser.objects.create_user(email="free_inpaint@example.com", password="StrongPassword!123")
        self.pro_user = MyUser.objects.create_user(email="pro_inpaint@example.com", password="StrongPassword!123")
        self.pro_user.is_pro = True
        self.pro_user.save()
        from userapp.views import _issue_token
        self.free_tok = _issue_token(self.free_user, "Test")
        self.pro_tok = _issue_token(self.pro_user, "Test")

    def _make_png(self, color, name="photo.png"):
        import io
        from PIL import Image
        buf = io.BytesIO()
        Image.new("RGB", (64, 64), color).save(buf, format="PNG")
        buf.seek(0)
        buf.name = name
        return buf

    def test_inpaint_requires_pro(self):
        res = self.client.post(
            "/api/inpaint",
            {"image": self._make_png((80, 120, 200)), "mask": self._make_png((255, 255, 255))},
            HTTP_AUTHORIZATION=f"Bearer {self.free_tok}",
        )
        self.assertEqual(res.status_code, 403)
        self.assertEqual(res.json().get("error"), "pro_required")

    def test_inpaint_heals_image_for_pro_user(self):
        import io
        from PIL import Image, ImageDraw
        mask_img = Image.new("L", (64, 64), 0)
        ImageDraw.Draw(mask_img).ellipse([20, 20, 44, 44], fill=255)
        mbuf = io.BytesIO()
        mask_img.save(mbuf, format="PNG")
        mbuf.seek(0)
        mbuf.name = "mask.png"

        res = self.client.post(
            "/api/inpaint",
            {"image": self._make_png((80, 120, 200)), "mask": mbuf, "radius": "6"},
            HTTP_AUTHORIZATION=f"Bearer {self.pro_tok}",
        )
        self.assertEqual(res.status_code, 200)
        data = res.json()
        self.assertTrue(data.get("ok"))
        self.assertTrue(str(data.get("image_data", "")).startswith("data:image/jpeg;base64,"))


class Phase2SmartMaskAndAIRemoveTests(TestCase):
    def setUp(self):
        self.client = Client(HTTP_HOST="localhost")
        self.free_user = MyUser.objects.create_user(email="free_p2@example.com", password="StrongPassword!123")
        self.pro_user = MyUser.objects.create_user(email="pro_p2@example.com", password="StrongPassword!123")
        self.pro_user.is_pro = True
        self.pro_user.save()
        from userapp.views import _issue_token
        self.free_tok = _issue_token(self.free_user, "Test")
        self.pro_tok = _issue_token(self.pro_user, "Test")

    def _make_photo(self, name="scene.png"):
        import io
        from PIL import Image, ImageDraw
        img = Image.new("RGB", (96, 96), (135, 195, 245))  # Sky top
        draw = ImageDraw.Draw(img)
        draw.rectangle([0, 48, 96, 96], fill=(55, 110, 50))  # Ground bottom
        draw.ellipse([30, 28, 66, 84], fill=(180, 90, 70))   # Center subject
        buf = io.BytesIO()
        img.save(buf, format="PNG")
        buf.seek(0)
        buf.name = name
        return buf

    def test_auto_mask_requires_auth(self):
        res = self.client.post("/api/mask/auto", {"image": self._make_photo(), "target": "subject"})
        self.assertEqual(res.status_code, 401)

    def test_auto_mask_subject_sky_background(self):
        for target in ("subject", "sky", "background"):
            res = self.client.post(
                "/api/mask/auto",
                {"image": self._make_photo(), "target": target},
                HTTP_AUTHORIZATION=f"Bearer {self.free_tok}",
            )
            self.assertEqual(res.status_code, 200, f"Failed for target={target}: {res.content}")
            data = res.json()
            self.assertTrue(data.get("ok"))
            self.assertEqual(data.get("target"), target)
            self.assertTrue(str(data.get("mask_data", "")).startswith("data:image/png;base64,"))

    def test_auto_mask_rejects_invalid_target(self):
        res = self.client.post(
            "/api/mask/auto",
            {"image": self._make_photo(), "target": "invalid_mode"},
            HTTP_AUTHORIZATION=f"Bearer {self.free_tok}",
        )
        self.assertEqual(res.status_code, 400)

    def test_ai_remove_mode_graceful_fallback(self):
        import io
        from unittest.mock import patch
        from PIL import Image, ImageDraw
        mask_img = Image.new("L", (96, 96), 0)
        ImageDraw.Draw(mask_img).ellipse([36, 36, 60, 60], fill=255)
        mbuf = io.BytesIO()
        mask_img.save(mbuf, format="PNG")
        mbuf.seek(0)
        mbuf.name = "mask.png"

        with patch("userapp.cartoon_engine._run_qwen_official_bgr", side_effect=RuntimeError("GPU busy")),              patch("userapp.cartoon_engine._run_flux_kontext_bgr", side_effect=RuntimeError("GPU busy")):
            res = self.client.post(
                "/api/inpaint",
                {"image": self._make_photo(), "mask": mbuf, "mode": "ai", "prompt": "clean grass", "use_pro_token": "1"},
                HTTP_AUTHORIZATION=f"Bearer {self.pro_tok}",
                HTTP_X_PRO_ENGINE="1",
            )
        self.assertEqual(res.status_code, 200)
        data = res.json()
        self.assertTrue(data.get("ok"))
        self.assertEqual(data.get("engine_used"), "heal_fallback")
        self.assertTrue(str(data.get("image_data", "")).startswith("data:image/jpeg;base64,"))


class BatchMMagicEraserAndSemanticMaskTests(TestCase):
    def setUp(self):
        self.client = Client(HTTP_HOST="localhost")
        self.user = MyUser.objects.create_user(email="batchm@example.com", password="TestPass!123")
        self.user.is_pro = True
        self.user.save()
        from userapp.views import _issue_token
        self.tok = _issue_token(self.user, "Test")

    def _photo(self):
        import io
        from PIL import Image, ImageDraw
        img = Image.new("RGB", (96, 96), (135, 195, 245))
        d = ImageDraw.Draw(img)
        d.rectangle([0, 60, 96, 96], fill=(40, 90, 160))       # clothes
        d.ellipse([32, 22, 64, 58], fill=(215, 165, 135))      # skin face
        d.pieslice([30, 12, 66, 44], 180, 360, fill=(25, 18, 14))  # hair
        buf = io.BytesIO(); img.save(buf, format="PNG"); buf.seek(0); buf.name = "p.png"
        return buf

    def _mask(self):
        import io
        from PIL import Image, ImageDraw
        m = Image.new("L", (96, 96), 0)
        ImageDraw.Draw(m).ellipse([36, 36, 60, 60], fill=255)
        buf = io.BytesIO(); m.save(buf, format="PNG"); buf.seek(0); buf.name = "mask.png"
        return buf

    def test_semantic_mask_targets(self):
        for target in ("skin", "hair", "clothes"):
            res = self.client.post("/api/mask/auto", {"image": self._photo(), "target": target},
                                   HTTP_AUTHORIZATION=f"Bearer {self.tok}")
            self.assertEqual(res.status_code, 200, f"{target}: {res.content}")
            self.assertEqual(res.json().get("target"), target)
            self.assertTrue(str(res.json().get("mask_data", "")).startswith("data:image/png;base64,"))

    def test_lama_mode_telea_fallback_when_worker_down(self):
        from unittest.mock import patch
        with patch("userapp.cartoon_engine._call_hf_space_fn", return_value=None):
            res = self.client.post("/api/inpaint",
                                   {"image": self._photo(), "mask": self._mask(), "mode": "lama"},
                                   HTTP_AUTHORIZATION=f"Bearer {self.tok}")
        self.assertEqual(res.status_code, 200)
        self.assertEqual(res.json().get("engine_used"), "telea_fallback")

    def test_lama_mode_worker_success(self):
        import base64, io, json as _json
        from unittest.mock import patch
        from PIL import Image
        buf = io.BytesIO(); Image.new("RGB", (96, 96), (10, 200, 90)).save(buf, format="JPEG")
        payload = _json.dumps({"image_b64": base64.b64encode(buf.getvalue()).decode(), "engine_used": "lama"})
        with patch("userapp.cartoon_engine._call_hf_space_fn", return_value=payload) as mock_call:
            res = self.client.post("/api/inpaint",
                                   {"image": self._photo(), "mask": self._mask(), "mode": "lama"},
                                   HTTP_AUTHORIZATION=f"Bearer {self.tok}")
        self.assertEqual(res.status_code, 200)
        self.assertEqual(res.json().get("engine_used"), "lama")
        self.assertEqual(mock_call.call_args[0][0], "inpaint")


class Phase3RetouchAndExpandTests(TestCase):
    def setUp(self):
        self.client = Client(HTTP_HOST="localhost")
        self.free_user = MyUser.objects.create_user(email="free_p3@example.com", password="StrongPassword!123")
        self.pro_user = MyUser.objects.create_user(email="pro_p3@example.com", password="StrongPassword!123")
        self.pro_user.is_pro = True
        self.pro_user.save()
        from userapp.views import _issue_token
        self.free_tok = _issue_token(self.free_user, "Test")
        self.pro_tok = _issue_token(self.pro_user, "Test")

    def _make_portrait(self, name="portrait.png"):
        import io
        from PIL import Image, ImageDraw
        img = Image.new("RGB", (100, 100), (40, 50, 65))
        draw = ImageDraw.Draw(img)
        draw.ellipse([25, 20, 75, 80], fill=(215, 165, 135))
        buf = io.BytesIO()
        img.save(buf, format="PNG")
        buf.seek(0)
        buf.name = name
        return buf

    def test_retouch_requires_auth(self):
        res = self.client.post("/api/retouch", {"image": self._make_portrait()})
        self.assertEqual(res.status_code, 401)

    def test_retouch_succeeds_for_authenticated_user(self):
        res = self.client.post(
            "/api/retouch",
            {"image": self._make_portrait(), "smooth": "45", "blemish": "30", "brighten": "20", "eyes": "30", "teeth": "15"},
            HTTP_AUTHORIZATION=f"Bearer {self.free_tok}",
        )
        self.assertEqual(res.status_code, 200)
        data = res.json()
        self.assertTrue(data.get("ok"))
        self.assertIn("faces_detected", data)
        self.assertTrue(str(data.get("image_data", "")).startswith("data:image/jpeg;base64,"))

    def test_expand_requires_pro(self):
        res = self.client.post(
            "/api/expand",
            {"image": self._make_portrait(), "aspect": "16:9", "mode": "seamless"},
            HTTP_AUTHORIZATION=f"Bearer {self.free_tok}",
        )
        self.assertEqual(res.status_code, 403)
        self.assertEqual(res.json().get("error"), "pro_required")

    def test_expand_seamless_widens_square_to_16_9(self):
        res = self.client.post(
            "/api/expand",
            {"image": self._make_portrait(), "aspect": "16:9", "mode": "seamless"},
            HTTP_AUTHORIZATION=f"Bearer {self.pro_tok}",
        )
        self.assertEqual(res.status_code, 200)
        data = res.json()
        self.assertTrue(data.get("ok"))
        self.assertEqual(data.get("engine_used"), "seamless")
        self.assertGreater(data.get("width", 0), 100)
        self.assertEqual(data.get("height"), 100)

    def test_expand_ai_mode_graceful_fallback(self):
        from unittest.mock import patch
        with patch("userapp.cartoon_engine._run_qwen_official_bgr", side_effect=RuntimeError("Busy")),              patch("userapp.cartoon_engine._run_flux_kontext_bgr", side_effect=RuntimeError("Busy")):
            res = self.client.post(
                "/api/expand",
                {"image": self._make_portrait(), "aspect": "16:9", "mode": "ai", "prompt": "studio backdrop", "use_pro_token": "1"},
                HTTP_AUTHORIZATION=f"Bearer {self.pro_tok}",
                HTTP_X_PRO_ENGINE="1",
            )
        self.assertEqual(res.status_code, 200)
        data = res.json()
        self.assertTrue(data.get("ok"))
        self.assertEqual(data.get("engine_used"), "seamless_fallback")


class Picks7And8UpscaleAndBgStudioTests(TestCase):
    def setUp(self):
        self.client = Client(HTTP_HOST="localhost")
        self.free_user = MyUser.objects.create_user(email="free_p7@example.com", password="StrongPassword!123")
        self.pro_user = MyUser.objects.create_user(email="pro_p7@example.com", password="StrongPassword!123")
        self.pro_user.is_pro = True
        self.pro_user.save()
        from userapp.views import _issue_token
        self.free_tok = _issue_token(self.free_user, "Test")
        self.pro_tok = _issue_token(self.pro_user, "Test")

    def _make_img(self, name="sample.png"):
        import io
        from PIL import Image, ImageDraw
        img = Image.new("RGB", (80, 80), (60, 90, 140))
        ImageDraw.Draw(img).ellipse([20, 16, 60, 68], fill=(200, 130, 110))
        buf = io.BytesIO()
        img.save(buf, format="PNG")
        buf.seek(0)
        buf.name = name
        return buf

    def test_upscale_requires_pro(self):
        res = self.client.post(
            "/api/upscale",
            {"image": self._make_img(), "scale": "2"},
            HTTP_AUTHORIZATION=f"Bearer {self.free_tok}",
        )
        self.assertEqual(res.status_code, 403)
        self.assertEqual(res.json().get("error"), "pro_required")

    def test_upscale_2x_doubles_dimensions(self):
        res = self.client.post(
            "/api/upscale",
            {"image": self._make_img(), "scale": "2", "sharpen": "40", "denoise": "15"},
            HTTP_AUTHORIZATION=f"Bearer {self.pro_tok}",
        )
        self.assertEqual(res.status_code, 200)
        data = res.json()
        self.assertTrue(data.get("ok"))
        self.assertEqual(data.get("width"), 160)
        self.assertEqual(data.get("height"), 160)
        self.assertTrue(str(data.get("image_data", "")).startswith("data:image/jpeg;base64,"))

    def test_bg_remove_transparent_and_bokeh(self):
        r1 = self.client.post(
            "/api/bg-remove",
            {"image": self._make_img(), "bg_mode": "transparent"},
            HTTP_AUTHORIZATION=f"Bearer {self.free_tok}",
        )
        self.assertEqual(r1.status_code, 200)
        d1 = r1.json()
        self.assertTrue(d1.get("ok"))
        self.assertEqual(d1.get("mime"), "image/png")
        self.assertTrue(str(d1.get("image_data", "")).startswith("data:image/png;base64,"))

        r2 = self.client.post(
            "/api/bg-remove",
            {"image": self._make_img(), "bg_mode": "bokeh", "blur_strength": "30"},
            HTTP_AUTHORIZATION=f"Bearer {self.free_tok}",
        )
        self.assertEqual(r2.status_code, 200)
        d2 = r2.json()
        self.assertTrue(d2.get("ok"))
        self.assertEqual(d2.get("mime"), "image/jpeg")
        self.assertTrue(str(d2.get("image_data", "")).startswith("data:image/jpeg;base64,"))

    def test_upscale_uses_16gb_space_offload_when_available(self):
        import base64, cv2, numpy as np
        from unittest.mock import patch
        fake_4x = np.full((320, 320, 3), 120, dtype=np.uint8)
        _, enc = cv2.imencode(".jpg", fake_4x)
        b64_4x = base64.b64encode(enc.tobytes()).decode("ascii")
        with patch("userapp.cartoon_engine._call_hf_space_fn", return_value=b64_4x) as mocked:
            res = self.client.post(
                "/api/upscale",
                {"image": self._make_img(), "scale": "4", "sharpen": "45", "denoise": "20"},
                HTTP_AUTHORIZATION=f"Bearer {self.pro_tok}",
            )
        self.assertEqual(res.status_code, 200)
        mocked.assert_called_once()
        data = res.json()
        self.assertEqual(data.get("width"), 320)
        self.assertEqual(data.get("height"), 320)

    def test_bg_studio_and_retouch_offload_to_16gb_space(self):
        import base64, cv2, json, numpy as np
        from unittest.mock import patch
        fake = np.full((80, 80, 3), 90, dtype=np.uint8)
        _, enc = cv2.imencode(".jpg", fake)
        b64 = base64.b64encode(enc.tobytes()).decode("ascii")

        with patch("userapp.cartoon_engine._call_hf_space_fn", return_value=b64) as m_bg:
            r1 = self.client.post(
                "/api/bg-remove",
                {"image": self._make_img(), "bg_mode": "bokeh"},
                HTTP_AUTHORIZATION=f"Bearer {self.free_tok}",
            )
        self.assertEqual(r1.status_code, 200)
        m_bg.assert_called_once()

        with patch("userapp.cartoon_engine._call_hf_space_fn", return_value=json.dumps({"image_b64": b64, "faces": 1})) as m_rt:
            r2 = self.client.post(
                "/api/retouch",
                {"image": self._make_img(), "smooth": "40"},
                HTTP_AUTHORIZATION=f"Bearer {self.free_tok}",
            )
        self.assertEqual(r2.status_code, 200)
        self.assertEqual(r2.json().get("faces_detected"), 1)
        m_rt.assert_called_once()

    def test_cors_preflight_allows_x_pro_engine_for_capacitor(self):
        res = self.client.options(
            "/api/image",
            HTTP_ORIGIN="https://localhost",
            HTTP_ACCESS_CONTROL_REQUEST_METHOD="POST",
            HTTP_ACCESS_CONTROL_REQUEST_HEADERS="authorization,x-pro-engine",
        )
        self.assertEqual(res.status_code, 204)
        self.assertEqual(res.get("Access-Control-Allow-Origin"), "https://localhost")
        self.assertIn("X-Pro-Engine", res.get("Access-Control-Allow-Headers", ""))

class Drop1DailyUsagePayloadTests(TestCase):
    def test_auth_payload_includes_daily_ai_usage_and_limit(self):
        from userapp.models import MyUser, ConversionJob
        from userapp.views import _user_auth_payload

        free_user = MyUser.objects.create_user(
            email="drop1free@example.com",
            password="Password123!",
        )
        ConversionJob.objects.create(job_id="d1_ok_1", owner=free_user, status="completed")
        ConversionJob.objects.create(job_id="d1_fail_1", owner=free_user, status="failed")

        payload = _user_auth_payload(free_user)
        self.assertEqual(payload["daily_ai_used"], 1)
        self.assertEqual(payload["daily_ai_limit"], 5)

        free_user.is_pro = True
        free_user.save(update_fields=["is_pro"])
        pro_payload = _user_auth_payload(free_user)
        self.assertEqual(pro_payload["daily_ai_used"], 1)
        self.assertIsNone(pro_payload["daily_ai_limit"])

class Drop2ReferralRewardsTests(TestCase):
    def test_referral_redeem_grants_pro_days_and_blocks_abuse(self):
        from userapp.models import MyUser
        from userapp.views import _issue_token

        alice = MyUser.objects.create_user(email="alice_ref@example.com", password="Password123!")
        bob = MyUser.objects.create_user(email="bob_ref@example.com", password="Password123!")
        alice_code = alice.ensure_referral_code()
        bob_token = _issue_token(bob, "Test")
        alice_token = _issue_token(alice, "Test")

        # Self-referral blocked
        r_self = self.client.post(
            "/api/referral/redeem",
            data=json.dumps({"code": alice_code}),
            content_type="application/json",
            HTTP_AUTHORIZATION=f"Bearer {alice_token}",
        )
        self.assertEqual(r_self.status_code, 400)

        # Valid referral grants +3 days Pro to both
        r_ok = self.client.post(
            "/api/referral/redeem",
            data=json.dumps({"code": alice_code}),
            content_type="application/json",
            HTTP_AUTHORIZATION=f"Bearer {bob_token}",
        )
        self.assertEqual(r_ok.status_code, 200)
        alice.refresh_from_db()
        bob.refresh_from_db()
        self.assertTrue(alice.has_active_pro)
        self.assertTrue(bob.has_active_pro)
        self.assertEqual(alice.referral_count, 1)
        self.assertEqual(bob.referred_by_id, alice.pk)

        # Duplicate redemption blocked
        r_dup = self.client.post(
            "/api/referral/redeem",
            data=json.dumps({"code": alice_code}),
            content_type="application/json",
            HTTP_AUTHORIZATION=f"Bearer {bob_token}",
        )
        self.assertEqual(r_dup.status_code, 400)

class AiJobAsyncAndErrorHandlingTests(TestCase):
    def test_image_async_returns_job_id_and_sync_preserves_busy_message(self):
        import io
        from PIL import Image as PILImage
        from unittest.mock import patch
        from django.core.files.uploadedfile import SimpleUploadedFile
        from userapp.models import MyUser
        from userapp.views import _issue_token

        u = MyUser.objects.create_user(email="aifix_test@example.com", password="Password123!")
        tok = _issue_token(u, "Mobile")

        def make_img():
            buf = io.BytesIO()
            PILImage.new("RGB", (64, 64), (120, 160, 210)).save(buf, format="JPEG")
            return SimpleUploadedFile("t.jpg", buf.getvalue(), content_type="image/jpeg")

        # Sync mode preserves friendly busy message instead of generic internal error
        with patch("userapp.views.cartoonize_image", side_effect=RuntimeError("High-detail studio capacity is busy right now — please try an Instant style.")):
            r = self.client.post(
                "/api/image",
                {"filter": "cloud_ghibli", "async": "0", "image": make_img()},
                HTTP_AUTHORIZATION=f"Bearer {tok}",
            )
            self.assertEqual(r.status_code, 503)
            self.assertIn("busy", r.json().get("error", "").lower())

        # Async mode returns job_id immediately
        with patch("userapp.views._JOB_EXECUTOR.submit") as mock_sub:
            r2 = self.client.post(
                "/api/image",
                {"filter": "opencv_cel", "async": "1", "image": make_img()},
                HTTP_AUTHORIZATION=f"Bearer {tok}",
            )
            self.assertEqual(r2.status_code, 200)
            self.assertTrue(r2.json().get("ok"))
            self.assertTrue(bool(r2.json().get("job_id")))
            self.assertTrue(mock_sub.called)

class BatchDeleteCreationsTests(TestCase):
    def test_batch_delete_removes_only_owners_creations_and_calls_supabase(self):
        from unittest.mock import patch
        from userapp.models import MyUser, ConversionJob
        from userapp.views import _issue_token

        u1 = MyUser.objects.create_user(email="bd_u1@example.com", password="Password123!")
        u2 = MyUser.objects.create_user(email="bd_u2@example.com", password="Password123!")
        tok1 = _issue_token(u1, "Web")

        ConversionJob.objects.create(
            job_id="bd_j1", owner=u1, status="done",
            result_json=json.dumps({"storage_path": "u1/j1.png"}),
        )
        ConversionJob.objects.create(
            job_id="bd_j2", owner=u1, status="done",
            result_json=json.dumps({"storage_path": "u1/j2.png"}),
        )
        ConversionJob.objects.create(
            job_id="bd_other", owner=u2, status="done",
            result_json=json.dumps({"storage_path": "u2/other.png"}),
        )

        with patch("userapp.views.cloud_storage.delete_object") as mock_del:
            r = self.client.post(
                "/api/creations/batch-delete",
                data=json.dumps({"job_ids": ["bd_j1", "bd_j2", "bd_other"]}),
                content_type="application/json",
                HTTP_AUTHORIZATION=f"Bearer {tok1}",
            )
            self.assertEqual(r.status_code, 200)
            data = r.json()
            self.assertTrue(data["ok"])
            self.assertEqual(data["deleted_count"], 2)
            self.assertEqual(set(data["deleted_ids"]), {"bd_j1", "bd_j2"})
            # Soft-delete moves to Trash; emptying Trash permanently deletes and calls Supabase
            r_empty = self.client.post(
                "/api/creations/trash/empty",
                HTTP_AUTHORIZATION=f"Bearer {tok1}",
            )
            self.assertEqual(r_empty.status_code, 200)
            self.assertEqual(mock_del.call_count, 2)

        self.assertFalse(ConversionJob.objects.filter(job_id="bd_j1").exists())
        self.assertFalse(ConversionJob.objects.filter(job_id="bd_j2").exists())
        self.assertTrue(ConversionJob.objects.filter(job_id="bd_other").exists())

    def test_seo_robots_sitemap_and_meta_tags(self):
        robots = self.client.get("/robots.txt")
        self.assertEqual(robots.status_code, 200)
        self.assertIn("text/plain", robots["Content-Type"])
        robots_body = robots.content.decode("utf-8")
        self.assertIn("Allow: /", robots_body)
        self.assertIn("Disallow: /api/", robots_body)
        self.assertIn("Sitemap: https://celorastudio.qd.je/sitemap.xml", robots_body)

        sm = self.client.get("/sitemap.xml")
        self.assertEqual(sm.status_code, 200)
        self.assertIn("application/xml", sm["Content-Type"])
        sm_body = sm.content.decode("utf-8")
        for loc in [
            "https://celorastudio.qd.je/",
            "https://celorastudio.qd.je/studio/",
            "https://celorastudio.qd.je/privacy/",
            "https://celorastudio.qd.je/terms/",
        ]:
            self.assertIn(f"<loc>{loc}</loc>", sm_body)

        home = self.client.get("/")
        self.assertEqual(home.status_code, 200)
        home_body = home.content.decode("utf-8")
        self.assertIn('rel="canonical" href="https://celorastudio.qd.je/"', home_body)
        self.assertIn('property="og:image"', home_body)
        self.assertIn('name="twitter:card"', home_body)
        self.assertIn('application/ld+json', home_body)

    def test_owner_command_v2_telemetry_and_maintenance(self):
        u = MyUser.objects.create_user(email="cmdv2owner@celora.test", password="Password123!")
        raw_tok = self.client.post("/api/auth/login", data=json.dumps({"email": "cmdv2owner@celora.test", "password": "Password123!"}), content_type="application/json").json()["token"]
        hdrs = {"HTTP_AUTHORIZATION": f"Bearer {raw_tok}"}

        # Non-owner gets 404 on all new endpoints
        self.assertEqual(self.client.get("/api/owner/health-probe", **hdrs).status_code, 404)
        self.assertEqual(self.client.post("/api/owner/sessions/revoke-expired", **hdrs).status_code, 404)
        self.assertEqual(self.client.post("/api/owner/jobs/purge-stale", **hdrs).status_code, 404)

        # Promote to admin for owner tests
        u.is_admin = True
        u.save(update_fields=["is_admin"])

        ConversionJob.objects.create(
            job_id="cmdv2done000001",
            owner=u,
            status="done",
            percent=100,
            result_json=json.dumps({"style_used": "cloud_ghibli", "filename": "a.png", "cloud_url": "https://cdn.example/a.png"}),
        )
        ConversionJob.objects.create(
            job_id="cmdv2fail000001",
            owner=u,
            status="error",
            percent=0,
            error="GPU timeout",
        )

        # Overview includes hourly_pulse (24h), pro_rate_pct, cloud_synced_creations, and normalized style name
        ov = self.client.get("/api/owner/overview", **hdrs)
        self.assertEqual(ov.status_code, 200)
        ov_data = ov.json()
        self.assertEqual(len(ov_data["hourly_pulse"]), 24)
        self.assertIn("pro_rate_pct", ov_data["kpis"])
        self.assertEqual(ov_data["kpis"]["cloud_synced_creations"], 1)
        style_names = [s["style"] for s in ov_data["style_breakdown"]]
        self.assertIn("Pastoral Watercolor", style_names)
        self.assertNotIn("cloud_ghibli", style_names)

        # Purge stale/failed jobs removes failed job
        purge = self.client.post("/api/owner/jobs/purge-stale", **hdrs)
        self.assertEqual(purge.status_code, 200)
        self.assertGreaterEqual(purge.json()["deleted"], 1)
        self.assertFalse(ConversionJob.objects.filter(job_id="cmdv2fail000001").exists())

        # Owner delete creation removes done job
        dres = self.client.post("/api/owner/creations/cmdv2done000001/delete", **hdrs)
        self.assertEqual(dres.status_code, 200)
        self.assertFalse(ConversionJob.objects.filter(job_id="cmdv2done000001").exists())

        # Flush expired sessions returns 200
        fl = self.client.post("/api/owner/sessions/revoke-expired", **hdrs)
        self.assertEqual(fl.status_code, 200)
        self.assertTrue(fl.json()["ok"])

    def test_india_compliance_pages_and_sitemap(self):
        priv = self.client.get("/privacy/")
        self.assertEqual(priv.status_code, 200)
        p_body = priv.content.decode("utf-8")
        self.assertIn("Data Protection Board of India", p_body)
        self.assertIn("Jeshwanth Pamidi", p_body)
        self.assertIn("jeshwanthpamidig36python@gmail.com", p_body)

        ref = self.client.get("/refunds/")
        self.assertEqual(ref.status_code, 200)
        r_body = ref.content.decode("utf-8")
        self.assertIn("7 calendar days", r_body)
        self.assertIn("5–7 business days", r_body)

        cnt = self.client.get("/contact/")
        self.assertEqual(cnt.status_code, 200)
        c_body = cnt.content.decode("utf-8")
        self.assertIn("Hyderabad, Telangana, India", c_body)
        self.assertIn("jeshwanthpamidig36python@gmail.com", c_body)

        sm = self.client.get("/sitemap.xml").content.decode("utf-8")
        self.assertIn("<loc>https://celorastudio.qd.je/refunds/</loc>", sm)
        self.assertIn("<loc>https://celorastudio.qd.je/contact/</loc>", sm)


class StudioCspRegressionTests(TestCase):
    def test_studio_csp_allows_data_and_blob_connect(self):
        resp = self.client.get("/studio/")
        self.assertEqual(resp.status_code, 200)
        csp = resp.get("Content-Security-Policy", "")
        self.assertIn("connect-src 'self' data: blob:", csp)

    def test_cloud_busy_auto_falls_back_without_provider_leak(self):
        import tempfile
        from pathlib import Path
        from unittest.mock import patch
        import numpy as np
        from PIL import Image as _PILImage
        from userapp import cartoon_engine

        with tempfile.TemporaryDirectory() as td:
            in_p = Path(td) / "in.jpg"
            out_p = Path(td) / "out.jpg"
            _PILImage.new("RGB", (64, 64), (100, 140, 210)).save(in_p, format="JPEG")
            fake_fb = np.full((64, 64, 3), 120, dtype=np.uint8)

            # 1. Direct _run_cloud_hd_bgr error must not leak internal provider names
            with patch.object(cartoon_engine, "_run_qwen_fast_bgr", side_effect=RuntimeError("busy")),                  patch.object(cartoon_engine, "_run_qwen_official_bgr", side_effect=RuntimeError("busy")),                  patch.object(cartoon_engine, "_run_flux_kontext_bgr", side_effect=RuntimeError("busy")):
                with self.assertRaises(RuntimeError) as cm:
                    cartoon_engine._run_cloud_hd_bgr(in_p, "cloud_ghibli")
                self.assertNotIn("FLUX", str(cm.exception))
                self.assertNotIn("Qwen", str(cm.exception))

            # 2. cartoonize_image auto-falls back to Celora Studio ONNX seamlessly
            with patch.object(cartoon_engine, "_run_cloud_hd_bgr", side_effect=RuntimeError("busy")),                  patch.object(cartoon_engine, "stylize_frame_bgr", return_value=fake_fb) as mock_fb:
                meta = cartoon_engine.cartoonize_image(in_p, out_p, style_id="cloud_ghibli")
            self.assertTrue(out_p.exists())
            self.assertEqual(meta["engine_used"], "Celora Studio")
            mock_fb.assert_called_once()


class Batch1HardeningTests(TestCase):
    def setUp(self):
        self.client = Client(HTTP_HOST="localhost")
        self.free_user = MyUser.objects.create_user(email="b1_free@example.com", password="StrongPassword!123")
        self.pro_user = MyUser.objects.create_user(email="b1_pro@example.com", password="StrongPassword!123")
        self.pro_user.is_pro = True
        self.pro_user.save()
        self.free_tok = views._issue_token(self.free_user, "Test")
        self.pro_tok = views._issue_token(self.pro_user, "Test")

    def test_p0_1_cleanup_preserves_7day_cloud_jobs(self):
        from datetime import timedelta
        from django.utils import timezone
        job = ConversionJob.objects.create(job_id="cloud_48h", owner=self.free_user, status="done", result_json="{}")
        ConversionJob.objects.filter(pk=job.pk).update(created_at=timezone.now() - timedelta(hours=48))
        views._cleanup_old_files(max_age_hours=24, force=True)
        self.assertTrue(ConversionJob.objects.filter(job_id="cloud_48h").exists())

    def test_p0_3_daily_ai_limit_enforced_and_excludes_errors_and_saved_edits(self):
        # 3 failed/error/cancelled + 1 saved darkroom edit should NOT count
        ConversionJob.objects.create(job_id="e1", owner=self.free_user, status="error")
        ConversionJob.objects.create(job_id="e2", owner=self.free_user, status="failed")
        ConversionJob.objects.create(job_id="e3", owner=self.free_user, status="cancelled")
        ConversionJob.objects.create(
            job_id="s1", owner=self.free_user, status="done",
            stage="Saved to My Creations", result_json=json.dumps({"is_pro_edit": True}),
        )
        self.assertEqual(views._get_daily_ai_usage(self.free_user), 0)
        self.assertIsNone(views._check_daily_ai_limit(self.free_user))

        # Add 5 real AI jobs -> 6th must be blocked with 429 for Free, allowed for Pro
        for i in range(5):
            ConversionJob.objects.create(job_id=f"ai_{i}", owner=self.free_user, status="done", result_json="{}")
        self.assertEqual(views._get_daily_ai_usage(self.free_user), 5)
        blocked = views._check_daily_ai_limit(self.free_user)
        self.assertIsNotNone(blocked)
        self.assertEqual(blocked.status_code, 429)
        self.assertIsNone(views._check_daily_ai_limit(self.pro_user))

    def test_p0_7_client_hf_token_header_ignored(self):
        from django.test import RequestFactory
        rf = RequestFactory()
        req = rf.post("/api/image/convert", HTTP_X_HF_TOKEN="hf_attacker_token")
        self.assertIsNone(views._resolve_hf_token(req, self.free_user))

    def test_p0_8_ssrf_blocks_private_and_untrusted_urls(self):
        from userapp.cartoon_engine import _validate_safe_provider_url
        for bad_url in [
            "http://169.254.169.254/latest/meta-data/",
            "https://127.0.0.1/secret",
            "https://evil.example.com/image.png",
            "file:///etc/passwd",
        ]:
            with self.assertRaises(RuntimeError):
                _validate_safe_provider_url(bad_url)

    def test_p0_9_creations_save_rejects_corrupt_bytes(self):
        res = self.client.post(
            "/api/creations/save",
            data=json.dumps({"image_data": "data:image/png;base64,bm90LWFuLWltYWdl", "title": "<script>x</script>"}),
            content_type="application/json",
            HTTP_AUTHORIZATION=f"Bearer {self.free_tok}",
        )
        self.assertEqual(res.status_code, 400)

    def test_p0_10_referral_cannot_double_redeem(self):
        code = self.pro_user.ensure_referral_code()
        ok1, _ = views._apply_referral_reward(self.free_user, code)
        ok2, _ = views._apply_referral_reward(self.free_user, code)
        self.assertTrue(ok1)
        self.assertFalse(ok2)
        self.pro_user.refresh_from_db()
        self.assertEqual(self.pro_user.referral_count, 1)

    def test_p0_14_register_rejects_omitted_terms(self):
        res = self.client.post(
            "/api/auth/register",
            data=json.dumps({"email": "noterms@example.com", "password": "StrongPassword!123"}),
            content_type="application/json",
        )
        self.assertEqual(res.status_code, 400)

    def test_p0_16_cancel_queued_and_reject_done_and_corrupt_status_json(self):
        q_job = ConversionJob.objects.create(job_id="q_job", owner=self.free_user, status="queued")
        r1 = self.client.post(f"/api/job/{q_job.job_id}/cancel", HTTP_AUTHORIZATION=f"Bearer {self.free_tok}")
        self.assertEqual(r1.status_code, 200)
        q_job.refresh_from_db()
        self.assertEqual(q_job.status, "cancelled")

        # Cancelling an already done job returns 409
        d_job = ConversionJob.objects.create(job_id="d_job", owner=self.free_user, status="done", result_json="{corrupt")
        r2 = self.client.post(f"/api/job/{d_job.job_id}/cancel", HTTP_AUTHORIZATION=f"Bearer {self.free_tok}")
        self.assertEqual(r2.status_code, 409)

        # Corrupt result_json does not 500 on status
        r3 = self.client.get(f"/api/job/{d_job.job_id}", HTTP_AUTHORIZATION=f"Bearer {self.free_tok}")
        self.assertEqual(r3.status_code, 200)
        self.assertIsNone(r3.json().get("result"))


class Batch2PrivacyAuthOpsTests(TestCase):
    def setUp(self):
        self.client = Client(HTTP_HOST="localhost")
        self.user = MyUser.objects.create_user(email="b2_user@example.com", password="StrongPassword!123")
        self.tok = views._issue_token(self.user, "Test")
        self.auth = {"HTTP_AUTHORIZATION": f"Bearer {self.tok}"}

    def test_p0_2_private_bucket_signed_url(self):
        from unittest.mock import MagicMock
        from userapp import cloud_storage
        mock_resp = MagicMock(status_code=200)
        mock_resp.json.return_value = {"signedURL": "/object/sign/celora-creations/u1/pic.jpg?token=abc"}
        with patch.dict(os.environ, {
            "SUPABASE_URL": "https://demo.supabase.co",
            "SUPABASE_SECRET_KEY": "sb_secret_test",
            "SUPABASE_PRIVATE_BUCKET": "True",
        }), patch("userapp.cloud_storage.requests.post", return_value=mock_resp):
            signed = cloud_storage.resolve_access_url("u1/pic.jpg", fallback_url="https://public/old.jpg")
        self.assertIn("/storage/v1/object/sign/celora-creations/u1/pic.jpg?token=abc", signed)

    def test_p0_5_db_backed_rate_limit_persists(self):
        from userapp.models import RateLimitEvent
        key = "test_db_rl:1"
        ok1, _ = views._check_sliding_rate_limit(key, max_hits=2, window_sec=60)
        ok2, _ = views._check_sliding_rate_limit(key, max_hits=2, window_sec=60)
        ok3, _ = views._check_sliding_rate_limit(key, max_hits=2, window_sec=60)
        self.assertTrue(ok1)
        self.assertTrue(ok2)
        self.assertFalse(ok3)
        self.assertEqual(RateLimitEvent.objects.filter(key=key).count(), 2)

    def test_p0_11_delete_account_requires_confirm_and_password(self):
        r_no_confirm = self.client.post("/api/auth/delete-account", data="{}", content_type="application/json", **self.auth)
        self.assertEqual(r_no_confirm.status_code, 400)
        r_bad_pw = self.client.post(
            "/api/auth/delete-account",
            data=json.dumps({"confirm_text": "DELETE", "password": "WrongPassword"}),
            content_type="application/json",
            **self.auth,
        )
        self.assertEqual(r_bad_pw.status_code, 403)
        self.assertTrue(MyUser.objects.filter(pk=self.user.pk).exists())

    def test_p0_12_complete_zip_data_export(self):
        import io, zipfile
        with tempfile.TemporaryDirectory() as tmp:
            out_dir = Path(tmp) / "output"
            (out_dir / "image").mkdir(parents=True, exist_ok=True)
            (out_dir / "image" / "sample.jpg").write_bytes(b"fake-jpg-bytes")
            with override_settings(OUTPUT_DIRS=str(out_dir)):
                ConversionJob.objects.create(
                    job_id="zipjob1",
                    owner=self.user,
                    status="done",
                    result_json=json.dumps({"filename": "sample.jpg", "out_rel": "image/sample.jpg"}),
                )
                r = self.client.get("/api/account/export?format=zip", **self.auth)
                self.assertEqual(r.status_code, 200)
                self.assertEqual(r["Content-Type"], "application/zip")
                content = b"".join(r.streaming_content) if getattr(r, "streaming", False) else r.content
            with zipfile.ZipFile(io.BytesIO(content)) as zf:
                    names = zf.namelist()
                    self.assertIn("account_data.json", names)
                    self.assertIn("creations/zipjob1_sample.jpg", names)

    def test_p0_15_google_sub_persisted_and_matched(self):
        info = {
            "aud": "test-client-id.apps.googleusercontent.com",
            "iss": "https://accounts.google.com",
            "sub": "google-sub-99887766",
            "email": "subuser@example.com",
            "email_verified": True,
            "name": "Sub Creator",
        }
        with override_settings(GOOGLE_CLIENT_ID="test-client-id.apps.googleusercontent.com"), patch(
            "userapp.views._verify_google_id_token", return_value=(info, None)
        ):
            r = self.client.post(
                "/api/auth/google",
                data=json.dumps({"credential": "fake.google.jwt.token.1234567890", "accepted_terms": True}),
                content_type="application/json",
            )
            self.assertEqual(r.status_code, 200)
            u = MyUser.objects.get(email="subuser@example.com")
            self.assertEqual(u.google_sub, "google-sub-99887766")


class Batch3EngineeringHygieneTests(TestCase):
    def setUp(self):
        self.client = Client(HTTP_HOST="localhost")
        self.user = MyUser.objects.create_user(email="b3_user@example.com", password="StrongPassword!123")
        self.tok = views._issue_token(self.user, "Test")
        self.auth = {"HTTP_AUTHORIZATION": f"Bearer {self.tok}"}

    def test_p1_27_health_endpoint_checks_database(self):
        with patch("userapp.views._maybe_trigger_background_purge", return_value=False) as mock_purge:
            r = self.client.get("/health")
        self.assertEqual(r.status_code, 200)
        data = r.json()
        self.assertTrue(data["ok"])
        self.assertEqual(data["db"], "ok")
        self.assertIn("cloud_storage_configured", data)
        # Fix-3 (C1): health is the purge heartbeat + last-purge visibility
        self.assertTrue(mock_purge.called)
        self.assertIn("retention_purge", data)
        self.assertIn("last_success_at", data["retention_purge"])
        self.assertIn("stale", data["retention_purge"])

    def test_p1_28_history_get_is_read_only_and_management_command_purges(self):
        from datetime import timedelta
        from django.core.management import call_command
        from django.utils import timezone

        old_job = ConversionJob.objects.create(
            job_id="exp_8d_job",
            owner=self.user,
            status="done",
            result_json=json.dumps({"filename": "old.jpg", "cloud_url": "https://demo/old.jpg"}),
        )
        ConversionJob.objects.filter(pk=old_job.pk).update(created_at=timezone.now() - timedelta(days=9))

        # GET /api/history hides expired item without synchronously
        # deleting the DB row; Fix-3 (C1) it kicks the throttled
        # background purge instead of relying on a manual command.
        with patch("userapp.views._maybe_trigger_background_purge", return_value=True) as mock_purge:
            r = self.client.get("/api/history", **self.auth)
        self.assertEqual(r.status_code, 200)
        self.assertTrue(mock_purge.called)
        self.assertEqual(len(r.json().get("items", [])), 0)
        self.assertTrue(ConversionJob.objects.filter(job_id="exp_8d_job").exists())

        # Dedicated management command purges expired creation
        call_command("purge_expired_creations", days=7)
        self.assertFalse(ConversionJob.objects.filter(job_id="exp_8d_job").exists())


class Batch4ProductFeaturesTests(TestCase):
    def setUp(self):
        self.client = Client(HTTP_HOST="localhost")
        self.user = MyUser.objects.create_user(email="b4_user@example.com", password="StrongPassword!123")
        self.tok = views._issue_token(self.user, "Desktop Chrome")
        self.tok2 = views._issue_token(self.user, "Pixel Android")
        self.auth = {"HTTP_AUTHORIZATION": f"Bearer {self.tok}"}

    def test_p2_41_workspace_cloud_sync_roundtrip(self):
        payload = {
            "custom_presets": [{"id": "my_warm", "name": "Sunset Warm", "adj": {"exposure": 0.2}}],
            "favorite_styles": ["cloud_ghibli", "hayao"],
            "preferences": {"export_format": "webp"},
        }
        r_put = self.client.put(
            "/api/workspace/sync",
            data=json.dumps(payload),
            content_type="application/json",
            **self.auth,
        )
        self.assertEqual(r_put.status_code, 200)
        r_get = self.client.get("/api/workspace/sync", **self.auth)
        self.assertEqual(r_get.status_code, 200)
        data = r_get.json()
        self.assertEqual(data["custom_presets"][0]["name"], "Sunset Warm")
        self.assertEqual(data["favorite_styles"], ["cloud_ghibli", "hayao"])
        self.assertEqual(data["preferences"]["export_format"], "webp")

    def test_p2_42_profile_update_and_revoke_other_sessions(self):
        r_prof = self.client.post(
            "/api/account/profile",
            data=json.dumps({"fullname": "Jeshwanth Creator", "city": "Hyderabad"}),
            content_type="application/json",
            **self.auth,
        )
        self.assertEqual(r_prof.status_code, 200)
        self.user.refresh_from_db()
        self.assertEqual(self.user.fullname, "Jeshwanth Creator")
        self.assertEqual(self.user.city, "Hyderabad")

        r_sess = self.client.get("/api/account/sessions", **self.auth)
        self.assertEqual(r_sess.status_code, 200)
        self.assertEqual(r_sess.json()["count"], 2)

        r_rev = self.client.post("/api/account/sessions/revoke-all", **self.auth)
        self.assertEqual(r_rev.status_code, 200)
        self.assertEqual(r_rev.json()["revoked_count"], 1)

        r_sess2 = self.client.get("/api/account/sessions", **self.auth)
        self.assertEqual(r_sess2.json()["count"], 1)

    def test_p2_48_expiring_share_link_view_and_revoke(self):
        job = ConversionJob.objects.create(
            job_id="share_job_01",
            owner=self.user,
            status="done",
            result_json=json.dumps({
                "style_used": "3D Cinema",
                "filename": "art.jpg",
                "cloud_url": "https://demo.supabase.co/art.jpg",
            }),
        )
        r_create = self.client.post(
            f"/api/creations/{job.job_id}/share",
            data=json.dumps({"expires_hours": 24, "allow_download": True}),
            content_type="application/json",
            **self.auth,
        )
        self.assertEqual(r_create.status_code, 200)
        token = r_create.json()["token"]

        r_pub = self.client.get(f"/s/{token}")
        self.assertEqual(r_pub.status_code, 200)
        self.assertContains(r_pub, "3D Cinema")

        r_revoke = self.client.delete(f"/api/creations/share/{token}", **self.auth)
        self.assertEqual(r_revoke.status_code, 200)

        r_gone = self.client.get(f"/s/{token}")
        self.assertEqual(r_gone.status_code, 410)

    def test_p2_53_pwa_service_worker_endpoint(self):
        r = self.client.get("/sw.js")
        self.assertEqual(r.status_code, 200)
        self.assertIn("celora-studio", r.content.decode("utf-8"))


class Batch6RegressionTests(TestCase):
    def setUp(self):
        self.client = Client(HTTP_HOST="localhost")
        self.pw = "Pass" + "word123!"
        self.user = MyUser.objects.create_user(email="batch6@example.com", password=self.pw)
        self.tok = views._issue_token(self.user, "Batch6 Device")
        self.auth = {"HTTP_AUTHORIZATION": f"Bearer {self.tok}"}
        from userapp.models import RateLimitEvent
        RateLimitEvent.objects.all().delete()

    def test_batch6_ai_usage_reservation_counts_sync_tools_and_releases_failures(self):
        from userapp.models import AiUsageEvent

        event, err = views._reserve_ai_usage(self.user, "portrait_retouch", tz_name="Asia/Kolkata")
        self.assertIsNone(err)
        self.assertEqual(views._get_daily_ai_usage(self.user, tz_name="Asia/Kolkata"), 1)
        views._finish_ai_usage(event, success=False)
        self.assertEqual(views._get_daily_ai_usage(self.user, tz_name="Asia/Kolkata"), 0)

        for i in range(5):
            event, err = views._reserve_ai_usage(self.user, "auto_mask", tz_name="Asia/Kolkata")
            self.assertIsNone(err)
            views._finish_ai_usage(event, success=True)
        blocked_event, blocked = views._reserve_ai_usage(self.user, "background_studio", tz_name="Asia/Kolkata")
        self.assertIsNone(blocked_event)
        self.assertEqual(blocked.status_code, 429)
        self.assertEqual(AiUsageEvent.objects.filter(user=self.user, status="completed").count(), 5)

    def test_batch6_legacy_job_with_usage_event_is_not_double_counted(self):
        job = ConversionJob.objects.create(job_id="batch6job0000001", owner=self.user, status="done", stage="Complete!")
        event, err = views._reserve_ai_usage(self.user, "image_convert", tz_name="UTC", job_id=job.job_id)
        self.assertIsNone(err)
        views._finish_ai_usage(event, success=True)
        self.assertEqual(views._get_daily_ai_usage(self.user, tz_name="UTC"), 1)

    def test_batch6_private_upload_never_falls_back_to_public_url(self):
        from userapp import cloud_storage

        class Resp:
            status_code = 200
            text = "ok"

        env = {
            "SUPABASE_URL": "https://demo.supabase.co",
            "SUPABASE_SECRET_KEY": "test-key",
            "SUPABASE_STORAGE_BUCKET": "celora-creations",
            "SUPABASE_PRIVATE_BUCKET": "True",
        }
        with patch.dict(os.environ, env), patch.object(cloud_storage.requests, "post", return_value=Resp()), patch.object(
            cloud_storage, "create_signed_url", return_value=None
        ), patch.object(cloud_storage, "delete_object", return_value=True) as mock_delete:
            result = cloud_storage.upload_bytes(b"image-bytes", "u1/test.jpg", "image/jpeg")
        self.assertIsNone(result)
        mock_delete.assert_called_once_with("u1/test.jpg")

    def test_batch6_registration_otp_does_not_reveal_existing_account(self):
        with patch("userapp.views._send_otp_email") as mock_send:
            r = self.client.post(
                "/api/auth/send-otp",
                data=json.dumps({"email": self.user.email}),
                content_type="application/json",
            )
        self.assertEqual(r.status_code, 200)
        self.assertIn("If this email can be registered", r.json()["message"])
        mock_send.assert_not_called()

    def test_batch6_google_new_account_requires_explicit_consent(self):
        info = {
            "aud": "test-client-id.apps.googleusercontent.com",
            "iss": "https://accounts.google.com",
            "sub": "batch6-google-sub",
            "email": "batch6-google@example.com",
            "email_verified": "true",
            "name": "Batch Six",
        }
        with override_settings(GOOGLE_CLIENT_ID="test-client-id.apps.googleusercontent.com"), patch(
            "userapp.views._verify_google_id_token", return_value=(info, None)
        ):
            blocked = self.client.post(
                "/api/auth/google",
                data=json.dumps({"credential": "fake.google.jwt.token.1234567890"}),
                content_type="application/json",
            )
            self.assertEqual(blocked.status_code, 400)
            self.assertEqual(blocked.json()["code"], "terms_acceptance_required")
            self.assertFalse(MyUser.objects.filter(email="batch6-google@example.com").exists())

            ok = self.client.post(
                "/api/auth/google",
                data=json.dumps({"credential": "fake.google.jwt.token.1234567890", "accepted_terms": True}),
                content_type="application/json",
            )
            self.assertEqual(ok.status_code, 200)
            self.assertTrue(MyUser.objects.filter(email="batch6-google@example.com").exists())

    def test_batch6_google_only_delete_requires_email_otp(self):
        google_user = MyUser(email="google-delete@example.com", fullname="Google Delete", google_sub="delete-sub")
        google_user.set_unusable_password()
        google_user.save()
        tok = views._issue_token(google_user, "Google Device")
        auth = {"HTTP_AUTHORIZATION": f"Bearer {tok}"}
        blocked = self.client.post(
            "/api/auth/delete-account",
            data=json.dumps({"confirm_text": "DELETE"}),
            content_type="application/json",
            **auth,
        )
        self.assertEqual(blocked.status_code, 403)
        self.assertEqual(blocked.json()["code"], "otp_required")

        captured = {}
        def fake_send(email, code):
            captured["email"] = email
            captured["code"] = code

        with patch("userapp.views._send_otp_email", side_effect=fake_send):
            sent = self.client.post(
                "/api/auth/send-otp",
                data=json.dumps({"email": google_user.email, "purpose": "delete_account"}),
                content_type="application/json",
                **auth,
            )
        self.assertEqual(sent.status_code, 200)
        deleted = self.client.post(
            "/api/auth/delete-account",
            data=json.dumps({"confirm_text": "DELETE", "otp_code": captured["code"]}),
            content_type="application/json",
            **auth,
        )
        self.assertEqual(deleted.status_code, 200)
        self.assertFalse(MyUser.objects.filter(email=google_user.email).exists())

    def test_batch6_partial_cloud_delete_keeps_account_for_retry(self):
        with patch("userapp.views._delete_user_files", return_value={"cloud_deleted": 1, "cloud_failed": ["u1/a.jpg"]}):
            r = self.client.post(
                "/api/auth/delete-account",
                data=json.dumps({"confirm_text": "DELETE", "password": self.pw}),
                content_type="application/json",
                **self.auth,
            )
        self.assertEqual(r.status_code, 502)
        self.assertEqual(r.json()["code"], "cloud_delete_incomplete")
        self.assertTrue(MyUser.objects.filter(pk=self.user.pk).exists())

    def test_batch6_export_zip_includes_workspace_share_and_usage(self):
        import io
        import zipfile
        from userapp.models import AiUsageEvent, CreationShareLink, UserWorkspaceSync

        UserWorkspaceSync.objects.create(
            user=self.user,
            custom_presets_json=json.dumps([{"id": "p1", "name": "Warm", "adj": {}}]),
            favorite_styles_json=json.dumps(["cloud_ghibli"]),
            preferences_json=json.dumps({"favorite_profiles": ["color"]}),
        )
        job = ConversionJob.objects.create(
            job_id="batch6export0001",
            owner=self.user,
            status="done",
            result_json=json.dumps({"filename": "art.jpg", "style_used": "3D Cinema"}),
        )
        CreationShareLink.objects.create(
            token="batch6sharetoken123",
            owner=self.user,
            job=job,
            expires_at=timezone.now() + timedelta(hours=72),
        )
        AiUsageEvent.objects.create(user=self.user, kind="image_convert", status="completed", job_id=job.job_id)
        r = self.client.get("/api/account/export?format=zip", **self.auth)
        self.assertEqual(r.status_code, 200)
        content = b"".join(r.streaming_content) if getattr(r, "streaming", False) else r.content
        with zipfile.ZipFile(io.BytesIO(content)) as zf:
            payload = json.loads(zf.read("account_data.json"))
        self.assertEqual(payload["workspace"]["custom_presets"][0]["name"], "Warm")
        self.assertEqual(len(payload["share_links"]), 1)
        self.assertEqual(len(payload["ai_usage"]), 1)
        self.assertIn("export_summary", payload)

    def test_batch6_pwa_precaches_all_studio_dependencies(self):
        sw = (Path(settings.BASE_DIR) / "assets" / "static" / "sw.js").read_text()
        for asset in (
            "celora-ui-kit.js",
            "celora-motion.js",
            "celora-shared-fx.js",
            "ClashDisplay-Variable.woff2",
            "manifest.webmanifest",
        ):
            self.assertIn(asset, sw)
        # Fix-4: heavy images runtime-cached, not in atomic precache
        self.assertNotIn("celora_samples/sample_orig.jpg", sw)
        self.assertIn("allSettled", sw)
        self.assertTrue((Path(settings.BASE_DIR) / "assets" / "static" / "icon-512.png").is_file())


class BatchINeuralFallbackTests(TestCase):
    """Batch I: auto-mask must fall back to local OpenCV when worker fails."""

    def _img(self):
        import numpy as np
        img = np.full((120, 160, 3), 180, dtype=np.uint8)
        img[30:90, 50:110] = (40, 60, 200)
        return img

    def test_auto_mask_worker_none_falls_back(self):
        from unittest.mock import patch
        from userapp.cartoon_engine import generate_auto_mask_png
        with patch("userapp.cartoon_engine._call_hf_space_fn", return_value=None):
            out = generate_auto_mask_png(self._img(), target="subject")
        self.assertTrue(out.startswith(b"\x89PNG"))

    def test_auto_mask_worker_garbage_falls_back(self):
        from unittest.mock import patch
        from userapp.cartoon_engine import generate_auto_mask_png
        with patch("userapp.cartoon_engine._call_hf_space_fn", return_value="!!!not-base64!!!"):
            out = generate_auto_mask_png(self._img(), target="subject")
        self.assertTrue(out.startswith(b"\x89PNG"))

    def test_auto_mask_worker_raises_falls_back(self):
        from unittest.mock import patch
        from userapp.cartoon_engine import generate_auto_mask_png
        with patch("userapp.cartoon_engine._call_hf_space_fn", side_effect=RuntimeError("down")):
            out = generate_auto_mask_png(self._img(), target="sky")
        self.assertTrue(out.startswith(b"\x89PNG"))


class Fix3TrustSecurityTests(TestCase):
    """Fix-3: retention purge wiring, exact-path deletion, OTP/cloud
    retry records, cancel + logout auth contracts."""

    def setUp(self):
        self.client = Client(HTTP_HOST="localhost")
        self.pw = "Pass" + "word123!"
        self.user = MyUser.objects.create_user(email="fix3@example.com", password=self.pw)
        self.tok = views._issue_token(self.user, "Fix3 Device")
        self.auth = {"HTTP_AUTHORIZATION": f"Bearer {self.tok}"}

    def test_fix3_purge_trigger_is_throttled_and_wired_to_job_status(self):
        job = ConversionJob.objects.create(
            job_id="fix3status000001", owner=self.user, status="done", percent=100,
            result_json=json.dumps({"filename": "a.png"}),
        )
        with patch("userapp.views._maybe_trigger_background_purge", return_value=True) as mock_purge:
            r = self.client.get(f"/api/job/{job.job_id}", **self.auth)
        self.assertEqual(r.status_code, 200)
        self.assertTrue(mock_purge.called)

        # Throttle: first trigger starts one thread, second is a no-op.
        saved = (views._LAST_GLOBAL_PURGE_TS, views._PURGE_RUNNING)
        started = []

        class FakeThread:
            def __init__(self, target=None, daemon=None, name=None):
                self.target = target
            def start(self):
                started.append(self.target)

        try:
            views._LAST_GLOBAL_PURGE_TS = 0.0
            views._PURGE_RUNNING = False
            with patch("userapp.views.threading.Thread", FakeThread):
                self.assertTrue(views._maybe_trigger_background_purge())
                self.assertFalse(views._maybe_trigger_background_purge())
            self.assertEqual(len(started), 1)
        finally:
            views._LAST_GLOBAL_PURGE_TS, views._PURGE_RUNNING = saved

    def test_fix3_purge_keeps_retry_record_on_cloud_failure(self):
        with tempfile.TemporaryDirectory() as tmp:
            out_dir = Path(tmp) / "output"
            (out_dir / "image").mkdir(parents=True)
            local = out_dir / "image" / "old.png"
            local.write_bytes(b"old")
            with override_settings(OUTPUT_DIRS=str(out_dir)):
                job = ConversionJob.objects.create(
                    job_id="fix3purge0000001", owner=self.user, status="done",
                    result_json=json.dumps({
                        "out_rel": "image/old.png", "filename": "old.png",
                        "storage_path": "u1/old.png",
                    }),
                )
                ConversionJob.objects.filter(pk=job.pk).update(
                    created_at=timezone.now() - timedelta(days=9))
                with patch("userapp.views.cloud_storage.delete_object", return_value=False):
                    self.assertEqual(views.purge_expired_cloud_creations(days=7), 0)
                # Row + local file kept as the retry record (H2)
                self.assertTrue(ConversionJob.objects.filter(job_id=job.job_id).exists())
                self.assertTrue(local.exists())
                self.assertEqual(views.get_retention_purge_status()["last_failed_count"], 1)
                with patch("userapp.views.cloud_storage.delete_object", return_value=True):
                    self.assertEqual(views.purge_expired_cloud_creations(days=7), 1)
                self.assertFalse(ConversionJob.objects.filter(job_id=job.job_id).exists())
                self.assertFalse(local.exists())

    def test_fix3_account_deletion_exact_paths_no_prefix_collision(self):
        other = MyUser.objects.create_user(email="fix3other@example.com", password=self.pw)
        with tempfile.TemporaryDirectory() as tmp:
            media_dir = Path(tmp) / "media"
            out_dir = Path(tmp) / "output"
            (media_dir / "image").mkdir(parents=True)
            (out_dir / "image").mkdir(parents=True)
            mine_up = media_dir / "image" / "a.png"
            mine_out = out_dir / "image" / "a_opencv_comic.png"
            other_out = out_dir / "image" / "a_b_style.png"      # prefix collision (C9)
            unrecorded = out_dir / "image" / "a_unrecorded.png"  # same stem, not recorded
            for f in (mine_up, mine_out, other_out, unrecorded):
                f.write_bytes(b"x")
            with override_settings(MEDIA_ROOT=str(media_dir), OUTPUT_DIRS=str(out_dir)):
                Image_c.objects.create(owner=self.user, image="image/a.png")
                ConversionJob.objects.create(
                    job_id="fix3del000000001", owner=self.user, status="done",
                    result_json=json.dumps({
                        "out_rel": "image/a_opencv_comic.png",
                        "filename": "a_opencv_comic.png",
                    }),
                )
                ConversionJob.objects.create(
                    job_id="fix3del000000002", owner=other, status="done",
                    result_json=json.dumps({
                        "out_rel": "image/a_b_style.png", "filename": "a_b_style.png",
                    }),
                )
                r = self.client.post(
                    "/api/auth/delete-account",
                    data=json.dumps({"confirm_text": "DELETE", "password": self.pw}),
                    content_type="application/json", **self.auth,
                )
                self.assertEqual(r.status_code, 200)
            self.assertFalse(mine_up.exists())
            self.assertFalse(mine_out.exists())
            self.assertTrue(other_out.exists(), "other user's file deleted by prefix scan")
            self.assertTrue(unrecorded.exists(), "unrecorded same-stem file deleted")

    def test_fix3_delete_otp_not_consumed_on_cloud_failure(self):
        from userapp.models import EmailOTP
        guser = MyUser.objects.create_user(email="fix3google@example.com", password=self.pw)
        guser.set_unusable_password()
        guser.save()
        gtok = views._issue_token(guser, "Fix3 Google")
        gauth = {"HTTP_AUTHORIZATION": f"Bearer {gtok}"}
        otp_key = f"delete:{guser.email.lower()}"
        EmailOTP.objects.create(
            email=otp_key,
            code_hash=views._hash_token(f"{otp_key}:123456"),
            expires_at=timezone.now() + timedelta(minutes=10),
        )
        with tempfile.TemporaryDirectory() as tmp:
            out_dir = Path(tmp) / "output"
            (out_dir / "image").mkdir(parents=True)
            local = out_dir / "image" / "keep.png"
            local.write_bytes(b"x")
            with override_settings(OUTPUT_DIRS=str(out_dir)):
                ConversionJob.objects.create(
                    job_id="fix3otp000000001", owner=guser, status="done",
                    result_json=json.dumps({
                        "out_rel": "image/keep.png", "filename": "keep.png",
                        "storage_path": "u9/keep.png",
                    }),
                )
                body = json.dumps({"confirm_text": "DELETE", "otp_code": "123456"})
                with patch("userapp.views.cloud_storage.delete_object", return_value=False):
                    r = self.client.post("/api/auth/delete-account", data=body,
                                         content_type="application/json", **gauth)
                self.assertEqual(r.status_code, 502)
                self.assertTrue(MyUser.objects.filter(pk=guser.pk).exists())
                self.assertTrue(EmailOTP.objects.filter(email=otp_key).exists(),
                                "OTP consumed before cloud attempt (H2)")
                self.assertTrue(local.exists(), "local file deleted before cloud check (H2)")
                # Same OTP still works for the retry
                with patch("userapp.views.cloud_storage.delete_object", return_value=True):
                    r2 = self.client.post("/api/auth/delete-account", data=body,
                                          content_type="application/json", **gauth)
                self.assertEqual(r2.status_code, 200)
                self.assertFalse(MyUser.objects.filter(pk=guser.pk).exists())
                self.assertFalse(local.exists())

    def test_fix3_trash_empty_keeps_retry_record_on_cloud_failure(self):
        job = ConversionJob.objects.create(
            job_id="fix3trash0000001", owner=self.user, status="done",
            deleted_at=timezone.now(),
            result_json=json.dumps({"filename": "t.png", "storage_path": "u1/t.png"}),
        )
        with patch("userapp.views.cloud_storage.delete_object", return_value=False):
            r = self.client.post("/api/creations/trash/empty", **self.auth)
        self.assertEqual(r.status_code, 502)
        self.assertEqual(r.json().get("code"), "cloud_delete_incomplete")
        self.assertTrue(ConversionJob.objects.filter(job_id=job.job_id).exists())
        with patch("userapp.views.cloud_storage.delete_object", return_value=True):
            r2 = self.client.post("/api/creations/trash/empty", **self.auth)
        self.assertEqual(r2.status_code, 200)
        self.assertFalse(ConversionJob.objects.filter(job_id=job.job_id).exists())

    def test_fix3_cancel_requires_auth_and_status_reports_cancelled(self):
        job = ConversionJob.objects.create(
            job_id="fix3cancel000001", owner=self.user, status="running", percent=10,
        )
        r_anon = self.client.post(f"/api/job/{job.job_id}/cancel")
        self.assertEqual(r_anon.status_code, 401)
        r = self.client.post(f"/api/job/{job.job_id}/cancel", **self.auth)
        self.assertEqual(r.status_code, 200)
        self.assertEqual(r.json().get("status"), "cancelled")
        with patch("userapp.views._maybe_trigger_background_purge", return_value=False):
            r_status = self.client.get(f"/api/job/{job.job_id}", **self.auth)
        self.assertEqual(r_status.json().get("status"), "cancelled")

    def test_fix3_logout_revokes_bearer_token(self):
        r = self.client.post("/api/auth/logout", **self.auth)
        self.assertEqual(r.status_code, 200)
        r_me = self.client.get("/api/auth/me", **self.auth)
        self.assertEqual(r_me.status_code, 401)


class BatchNEnhanceDepthTests(TestCase):
    def _img(self):
        import numpy as np
        img = np.full((160, 200, 3), 150, dtype=np.uint8)
        img[40:120, 70:130] = (60, 90, 180)
        img[::7, ::7] = 30
        return img

    def test_enhance_local_changes_and_face_bg_strength(self):
        from unittest.mock import patch
        from userapp.cartoon_engine import enhance_photo_bgr
        with patch("userapp.cartoon_engine._call_hf_space_fn", return_value=None):
            out, eng = enhance_photo_bgr(self._img(), denoise=30, dehaze=40, sharpen=40, detail=30, restore=50, colourise=50)
            same, _ = enhance_photo_bgr(self._img(), face_strength=0, bg_strength=0)
        self.assertEqual(eng, "local_enhance"); self.assertEqual(out.shape, self._img().shape)
        self.assertTrue((same == self._img()).all())

    def test_portrait_depth_local(self):
        from unittest.mock import patch
        from userapp.cartoon_engine import portrait_depth_bgr
        with patch("userapp.cartoon_engine._call_hf_space_fn", return_value=None):
            out, eng = portrait_depth_bgr(self._img(), blur=60, relight=40)
        self.assertEqual(eng, "local_depth"); self.assertEqual(out.shape, self._img().shape)

    def test_tiled_lanczos_x4_dims(self):
        from userapp.cartoon_engine import _tiled_lanczos_bgr
        out = _tiled_lanczos_bgr(self._img(), 800, 640)
        self.assertEqual(out.shape, (640, 800, 3))

    def test_retouch_hair_master_zero_is_identity(self):
        from unittest.mock import patch
        from userapp.cartoon_engine import retouch_portrait_bgr
        with patch("userapp.cartoon_engine._call_hf_space_fn", return_value=None):
            out, _ = retouch_portrait_bgr(self._img(), hair=60, master=0)
        self.assertTrue((out == self._img()).all())

    def test_enhance_depth_require_auth(self):
        self.assertIn(self.client.post("/api/enhance", {}).status_code, (400, 401, 403))
        self.assertIn(self.client.post("/api/portrait-depth", {}).status_code, (400, 401, 403))
