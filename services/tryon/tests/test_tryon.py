import importlib
import httpx
from fastapi.testclient import TestClient
from unittest.mock import patch
from app.main import app

route = importlib.import_module('app.routes.tryon')
client = TestClient(app)

def files():
    return {'person': ('person.png', b'person-image', 'image/png'), 'garment': ('garment.png', b'garment-image', 'image/png')}

def test_configuration_and_validation():
    with patch.object(route, 'MODEL_API_URL', None):
        assert client.post('/tryon', files=files()).status_code == 503
    invalid = files()
    invalid['person'] = ('text.txt', b'bad', 'text/plain')
    assert client.post('/tryon', files=invalid).status_code == 400
    assert client.get('/health').status_code == 200

def test_model_contract_and_image_response():
    original_client = httpx.AsyncClient
    result = b'\x89PNG\r\n\x1a\nimage-result'
    def respond(request):
        assert str(request.url) == 'https://model.example/generate'
        assert request.headers['X-API-Key'] == 'fixture'
        assert b'name="person"' in request.content and b'name="garment"' in request.content
        assert b'person-image' in request.content and b'garment-image' in request.content
        assert b'name="steps"' in request.content and b'30' in request.content
        return httpx.Response(200, content=result, headers={'content-type': 'image/png'})
    with patch.object(route, 'MODEL_API_URL', 'https://model.example'), patch.object(route, 'MODEL_API_KEY', 'fixture'), patch.object(route.httpx, 'AsyncClient', side_effect=lambda **kwargs: original_client(transport=httpx.MockTransport(respond), **kwargs)):
        response = client.post('/tryon', files=files())
        assert response.status_code == 200
        assert response.content == result

def test_provider_failure():
    original_client = httpx.AsyncClient
    with patch.object(route, 'MODEL_API_URL', 'https://model.example'), patch.object(route, 'MODEL_API_KEY', 'fixture'), patch.object(route.httpx, 'AsyncClient', side_effect=lambda **kwargs: original_client(transport=httpx.MockTransport(lambda request: httpx.Response(500)), **kwargs)):
        assert client.post('/tryon', files=files()).status_code == 502


def test_garment_description_forwarding_and_fallback():
    original_client = httpx.AsyncClient
    received = []

    def respond(request):
        part = request.content.split(b'name="description"', 1)[1]
        received.append(part.split(b'\r\n\r\n', 1)[1].split(b'\r\n', 1)[0].decode())
        return httpx.Response(200, content=b'png-result', headers={'content-type': 'image/png'})

    with patch.object(route, 'MODEL_API_URL', 'https://model.example'), patch.object(route, 'MODEL_API_KEY', 'fixture'), patch.object(route.httpx, 'AsyncClient', side_effect=lambda **kwargs: original_client(transport=httpx.MockTransport(respond), **kwargs)):
        assert client.post('/tryon', files=files(), data={'description': 'black fitted cotton tank top'}).status_code == 200
        assert client.post('/tryon', files=files()).status_code == 200
        assert client.post('/tryon', files=files(), data={'description': '   '}).status_code == 200
        assert client.post('/tryon', files=files(), data={'description': 'x' * 501}).status_code == 422
    assert received == ['black fitted cotton tank top', 'a clothing item', 'a clothing item']


def test_category_forwarding_requires_model_support():
    original_client = httpx.AsyncClient
    received = []
    def respond(request):
        received.append(request.content)
        return httpx.Response(200, content=b'png', headers={'content-type': 'image/png'})
    with patch.object(route, 'MODEL_API_URL', 'https://model.example'), patch.object(route, 'MODEL_API_KEY', 'fixture'), patch.object(route.httpx, 'AsyncClient', side_effect=lambda **kwargs: original_client(transport=httpx.MockTransport(respond), **kwargs)):
        with patch.object(route, 'MODEL_API_SUPPORTS_CATEGORY', False):
            assert client.post('/tryon', files=files(), data={'category': 'shoes'}).status_code == 200
        with patch.object(route, 'MODEL_API_SUPPORTS_CATEGORY', True):
            assert client.post('/tryon', files=files(), data={'category': 'shoes'}).status_code == 200
            assert client.post('/tryon', files=files()).status_code == 200
        assert client.post('/tryon', files=files(), data={'category': 'invalid'}).status_code == 422
    assert b'name="category"' not in received[0]
    assert b'name="category"' in received[1] and b'\r\n\r\nshoes\r\n' in received[1]
    assert b'\r\n\r\nunknown\r\n' in received[2]


def test_model_refusal_reason_reaches_the_app():
    original_client = httpx.AsyncClient
    reply = lambda request: httpx.Response(400, json={'detail': 'Shoes and accessories aren’t supported yet.'})
    with patch.object(route, 'MODEL_API_URL', 'https://model.example'), patch.object(route, 'MODEL_API_KEY', 'fixture'), patch.object(route, 'MODEL_API_SUPPORTS_CATEGORY', True), patch.object(route.httpx, 'AsyncClient', side_effect=lambda **kwargs: original_client(transport=httpx.MockTransport(reply), **kwargs)):
        response = client.post('/tryon', files=files(), data={'category': 'shoes'})
    assert response.status_code == 400 and 'Shoes' in response.json()['detail']
