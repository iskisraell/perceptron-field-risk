"""API didática da atividade FIAP: Lambda Function URL + RDS PostgreSQL."""

import json
import os
from typing import Any

import pg8000.dbapi


def _response(status_code: int, body: Any) -> dict[str, Any]:
    return {
        "statusCode": status_code,
        "headers": {"Content-Type": "application/json; charset=utf-8", "Access-Control-Allow-Origin": "*"},
        "body": json.dumps(body, ensure_ascii=False, default=str),
    }


def _path(event: dict[str, Any]) -> str:
    return (
        event.get("rawPath")
        or event.get("requestContext", {}).get("http", {}).get("path")
        or event.get("path")
        or "/"
    )


def _connection() -> pg8000.dbapi.Connection:
    return pg8000.dbapi.connect(
        host=os.environ["DB_HOST"],
        database=os.environ.get("DB_NAME", "postgres"),
        user=os.environ.get("DB_USER", "postgres"),
        password=os.environ["DB_PASS"],
        port=int(os.environ.get("DB_PORT", "5432")),
        timeout=10,
    )


def lambda_handler(event: dict[str, Any], _context: Any) -> dict[str, Any]:
    route = _path(event)

    if route == "/health":
        return _response(200, {"status": "ok", "service": "flexmedia", "version": "1.0.0"})

    if route == "/filmes":
        try:
            connection = _connection()
            try:
                cursor = connection.cursor()
                cursor.execute("SELECT id, titulo, categoria FROM filmes ORDER BY id")
                filmes = [
                    {"id": row[0], "titulo": row[1], "categoria": row[2]}
                    for row in cursor.fetchall()
                ]
            finally:
                connection.close()
            return _response(200, filmes)
        except Exception as error:  # noqa: BLE001 - mensagem didática para a atividade
            return _response(500, {"error": "database_error", "message": str(error)})

    return _response(200, {"message": "API FlexMedia online", "routes": ["/health", "/filmes"]})
