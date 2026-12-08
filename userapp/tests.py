from django.test import TestCase, Client


class CeloraApiSecurityTests(TestCase):
    def setUp(self):
        self.client = Client()

    def test_styles_endpoint_lists_public_safe_names(self):
        resp = self.client.get("/api/styles")
        self.assertEqual(resp.status_code, 200)
        data = resp.json()
        self.assertTrue(data.get("ok"))
        titles = [s["title"] for s in data.get("styles", [])]
        self.assertNotIn("Studio Ghibli HD", titles)
        self.assertNotIn("Pixar 3D Animation", titles)

    def test_legacy_routes_redirect_to_celora_home(self):
        for route in ("/user-login", "/about", "/contact", "/base"):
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
