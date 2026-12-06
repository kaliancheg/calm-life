import os
import unittest
from datetime import date, datetime, timedelta
from unittest.mock import patch

from app import (
    SERVER_TIMEZONE,
    _mini_mvp_candidate_times,
    _mini_mvp_parse_requested_date,
    app,
)


class JsonResponse:
    status_code = 200

    def __init__(self, value):
        self.value = value

    def json(self):
        return self.value


class MiniMvpBookingTests(unittest.TestCase):
    def setUp(self):
        app.config['TESTING'] = True
        self.client = app.test_client()

    def future_weekday(self):
        current_date = datetime.now(SERVER_TIMEZONE).date()
        days_until_monday = (7 - current_date.weekday()) % 7 or 7
        return current_date + timedelta(days=days_until_monday)

    def test_candidate_times_enforce_four_hour_notice_and_working_days(self):
        today = date(2026, 12, 7)
        now = SERVER_TIMEZONE.localize(datetime(2026, 12, 7, 9, 0))
        self.assertEqual(
            _mini_mvp_candidate_times(today, now),
            ['13:00', '14:00', '15:00', '16:00'],
        )
        self.assertEqual(_mini_mvp_candidate_times(date(2026, 12, 12), now), [])

    def test_requested_date_parser_understands_common_russian_phrases(self):
        today = date(2026, 12, 7)

        self.assertEqual(
            _mini_mvp_parse_requested_date('завтра в 10', today),
            date(2026, 12, 8),
        )
        self.assertEqual(
            _mini_mvp_parse_requested_date('в следующую среду', today),
            date(2026, 12, 9),
        )
        self.assertEqual(
            _mini_mvp_parse_requested_date('15 декабря', today),
            date(2026, 12, 15),
        )
        self.assertEqual(
            _mini_mvp_parse_requested_date('15.12', today),
            date(2026, 12, 15),
        )
        self.assertIsNone(_mini_mvp_parse_requested_date('31.02.2026', today))

    @patch.dict(os.environ, {
        'MINI_MVP_SHEETS_WEB_APP_URL': 'https://script.example/exec',
        'MINI_MVP_SHEETS_TOKEN': 'test-token',
    })
    @patch('app.http_requests.post')
    def test_slots_exclude_times_returned_as_busy(self, post):
        post.return_value = JsonResponse({'ok': True, 'busy_slots': ['09:00']})
        selected_date = self.future_weekday().isoformat()

        response = self.client.get('/api/mini-mvp/booking/slots?date=' + selected_date)

        self.assertEqual(response.status_code, 200)
        self.assertNotIn('09:00', response.get_json()['slots'])
        self.assertIn('08:00', response.get_json()['slots'])
        self.assertEqual(post.call_args.kwargs['json']['action'], 'list_bookings')
        self.assertEqual(post.call_args.kwargs['json']['token'], 'test-token')

    @patch.dict(os.environ, {
        'MINI_MVP_SHEETS_WEB_APP_URL': 'https://script.example/exec',
        'MINI_MVP_SHEETS_TOKEN': 'test-token',
    })
    @patch('app.http_requests.post')
    def test_text_date_is_parsed_before_checking_slots(self, post):
        post.return_value = JsonResponse({'ok': True, 'busy_slots': []})

        response = self.client.post(
            '/api/mini-mvp/booking/slots',
            json={'date_text': 'в следующий понедельник в 10'},
        )

        self.assertEqual(response.status_code, 200)
        self.assertEqual(
            post.call_args.kwargs['json']['date'],
            _mini_mvp_parse_requested_date('в следующий понедельник').isoformat(),
        )
        self.assertEqual(response.get_json()['date'], post.call_args.kwargs['json']['date'])

    @patch.dict(os.environ, {
        'MINI_MVP_SHEETS_WEB_APP_URL': 'https://script.example/exec',
        'MINI_MVP_SHEETS_TOKEN': 'test-token',
    })
    @patch('app.http_requests.post')
    def test_booking_is_saved_without_collecting_email(self, post):
        post.return_value = JsonResponse({'ok': True, 'booking_id': 1001})
        selected_date = self.future_weekday().isoformat()

        response = self.client.post('/api/mini-mvp/booking', json={
            'date': selected_date,
            'time': '10:00',
            'name': '  Анна   Смирнова ',
            'phone': '+7 900 000-00-00',
            'comment': ' Первичная консультация ',
            'consent': True,
        })

        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.get_json()['booking_id'], '1001')
        request_payload = post.call_args.kwargs['json']
        self.assertEqual(request_payload['name'], 'Анна Смирнова')
        self.assertEqual(request_payload['comment'], 'Первичная консультация')
        self.assertNotIn('email', request_payload)

    @patch.dict(os.environ, {
        'MINI_MVP_SHEETS_WEB_APP_URL': 'https://script.example/exec',
        'MINI_MVP_SHEETS_TOKEN': 'test-token',
    })
    @patch('app.http_requests.post')
    def test_conflicting_booking_is_reported_as_unavailable(self, post):
        post.return_value = JsonResponse({'ok': False, 'error': 'slot_taken'})

        response = self.client.post('/api/mini-mvp/booking', json={
            'date': self.future_weekday().isoformat(),
            'time': '10:00',
            'name': 'Анна Смирнова',
            'phone': '+7 900 000-00-00',
            'comment': '',
            'consent': True,
        })

        self.assertEqual(response.status_code, 409)
        self.assertIn('заняли', response.get_json()['error'])

    @patch('app.http_requests.post')
    def test_booking_without_consent_is_rejected_before_sheets_call(self, post):
        response = self.client.post('/api/mini-mvp/booking', json={
            'date': self.future_weekday().isoformat(),
            'time': '10:00',
            'name': 'Анна Смирнова',
            'phone': '+7 900 000-00-00',
            'comment': '',
            'consent': False,
        })

        self.assertEqual(response.status_code, 400)
        post.assert_not_called()

    @patch.dict(os.environ, {
        'MINI_MVP_SHEETS_WEB_APP_URL': 'https://script.example/exec',
        'MINI_MVP_SHEETS_TOKEN': 'test-token',
    })
    @patch('app.http_requests.post')
    def test_invalid_phone_is_rejected_without_saving(self, post):
        response = self.client.post('/api/mini-mvp/booking', json={
            'date': self.future_weekday().isoformat(),
            'time': '10:00',
            'name': 'Анна Смирнова',
            'phone': 'not a phone',
            'comment': '',
            'consent': True,
        })

        self.assertEqual(response.status_code, 400)
        post.assert_not_called()

    @patch.dict(os.environ, {
        'MINI_MVP_SHEETS_WEB_APP_URL': 'https://script.example/exec',
        'MINI_MVP_SHEETS_TOKEN': 'test-token',
    })
    @patch('app.http_requests.post')
    def test_booking_lookup_checks_phone_and_returns_current_slot(self, post):
        post.return_value = JsonResponse({
            'ok': True,
            'booking_id': '1001',
            'date': '2026-12-08',
            'time': '15:00',
        })

        response = self.client.post('/api/mini-mvp/booking/lookup', json={
            'booking_id': '01001',
            'phone': ' +7 900 000-00-00 ',
        })

        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.get_json()['booking_id'], '1001')
        self.assertEqual(response.get_json()['date'], '2026-12-08')
        self.assertEqual(post.call_args.kwargs['json']['action'], 'lookup_booking')
        self.assertEqual(post.call_args.kwargs['json']['booking_id'], '1001')

    @patch.dict(os.environ, {
        'MINI_MVP_SHEETS_WEB_APP_URL': 'https://script.example/exec',
        'MINI_MVP_SHEETS_TOKEN': 'test-token',
    })
    @patch('app.http_requests.post')
    def test_missing_booking_is_reported_without_disclosing_sheet_details(self, post):
        post.return_value = JsonResponse({'ok': False, 'error': 'booking_not_found'})

        response = self.client.post('/api/mini-mvp/booking/lookup', json={
            'booking_id': '1001',
            'phone': '+7 900 000-00-00',
        })

        self.assertEqual(response.status_code, 404)
        self.assertIn('не найдена', response.get_json()['error'])

    @patch.dict(os.environ, {
        'MINI_MVP_SHEETS_WEB_APP_URL': 'https://script.example/exec',
        'MINI_MVP_SHEETS_TOKEN': 'test-token',
    })
    @patch('app.http_requests.post')
    def test_reschedule_returns_the_confirmed_slot(self, post):
        post.return_value = JsonResponse({'ok': True, 'booking_id': '1001'})
        selected_date = self.future_weekday().isoformat()

        response = self.client.post('/api/mini-mvp/booking/reschedule', json={
            'booking_id': '1001',
            'phone': '+7 900 000-00-00',
            'date': selected_date,
            'time': '10:00',
            'consent': True,
        })

        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.get_json()['booking_id'], '1001')
        self.assertEqual(response.get_json()['date'], selected_date)
        self.assertEqual(response.get_json()['time'], '10:00')
        self.assertEqual(post.call_args.kwargs['json']['action'], 'reschedule_booking')

    @patch.dict(os.environ, {
        'MINI_MVP_SHEETS_WEB_APP_URL': 'https://script.example/exec',
        'MINI_MVP_SHEETS_TOKEN': 'test-token',
    })
    @patch('app.http_requests.post')
    def test_reschedule_requires_confirmation_and_reports_slot_conflict(self, post):
        payload = {
            'booking_id': '1001',
            'phone': '+7 900 000-00-00',
            'date': self.future_weekday().isoformat(),
            'time': '10:00',
            'consent': False,
        }
        response = self.client.post('/api/mini-mvp/booking/reschedule', json=payload)

        self.assertEqual(response.status_code, 400)
        post.assert_not_called()

        payload['consent'] = True
        post.return_value = JsonResponse({'ok': False, 'error': 'slot_taken'})
        response = self.client.post('/api/mini-mvp/booking/reschedule', json=payload)

        self.assertEqual(response.status_code, 409)
        self.assertIn('заняли', response.get_json()['error'])
        self.assertEqual(post.call_args.kwargs['json']['action'], 'reschedule_booking')

        post.return_value = JsonResponse({'ok': False, 'error': 'invalid_booking'})
        response = self.client.post('/api/mini-mvp/booking/reschedule', json=payload)

        self.assertEqual(response.status_code, 400)
        self.assertIn('время недоступно', response.get_json()['error'])

    @patch.dict(os.environ, {}, clear=True)
    def test_slots_report_unconfigured_sheets_integration(self):
        response = self.client.get(
            '/api/mini-mvp/booking/slots?date=' + self.future_weekday().isoformat()
        )

        self.assertEqual(response.status_code, 503)
        self.assertIn('не настроена', response.get_json()['error'])

    def test_mini_mvp_page_keeps_booking_inside_chat_input(self):
        response = self.client.get('/mini-mvp')
        page = response.get_data(as_text=True)

        self.assertEqual(response.status_code, 200)
        self.assertIn('chat-form', page)
        self.assertNotIn('booking-form', page)
        self.assertIn('записаться на консультацию-беседу', page)


if __name__ == '__main__':
    unittest.main()
