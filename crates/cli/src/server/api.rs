//! JSON endpoints behind `packages/app/src/platform/cli.ts`. Errors are `{ code, message }`.

use std::sync::Arc;

use axum::Router;
use axum::body::Bytes;
use axum::extract::{DefaultBodyLimit, Query, State};
use axum::http::{HeaderValue, StatusCode, header};
use axum::response::{IntoResponse, Response};
use axum::routing::{get, post};
use axum::{Json, extract::Json as JsonBody};
use markdown_os_core::{
    Doc, Error, ErrorCode, ImageType, MAX_DOC_BYTES, MAX_IMAGE_BYTES, Workspace,
};
use serde::{Deserialize, Serialize};

use crate::launch;

type Shared = State<Arc<Workspace>>;

pub fn routes(workspace: Arc<Workspace>) -> Router {
    // JSON escaping makes a document's body somewhat larger than the document.
    let doc_limit = MAX_DOC_BYTES + MAX_DOC_BYTES / 2;
    Router::new()
        .route("/api/files", get(list))
        .route(
            "/api/doc",
            get(read)
                .put(write)
                .post(create)
                .delete(delete)
                .layer(DefaultBodyLimit::max(doc_limit)),
        )
        .route("/api/rename", post(rename))
        .route(
            "/api/image",
            get(image)
                .post(save_image)
                .layer(DefaultBodyLimit::max(MAX_IMAGE_BYTES)),
        )
        .route("/api/reveal", post(reveal))
        .with_state(workspace)
}

struct ApiError(Error);

impl IntoResponse for ApiError {
    fn into_response(self) -> Response {
        let status = match self.0.code {
            ErrorCode::NotFound => StatusCode::NOT_FOUND,
            ErrorCode::Exists | ErrorCode::Conflict => StatusCode::CONFLICT,
            ErrorCode::InvalidPath | ErrorCode::Unsupported => StatusCode::BAD_REQUEST,
            ErrorCode::NotUtf8 => StatusCode::UNPROCESSABLE_ENTITY,
            ErrorCode::TooLarge => StatusCode::PAYLOAD_TOO_LARGE,
            ErrorCode::Io => StatusCode::INTERNAL_SERVER_ERROR,
        };
        (status, Json(self.0)).into_response()
    }
}

/// Runs file-system work off the async thread.
async fn blocking<T: Send + 'static>(
    work: impl FnOnce() -> markdown_os_core::Result<T> + Send + 'static,
) -> Result<T, ApiError> {
    tokio::task::spawn_blocking(work)
        .await
        .map_err(|_| ApiError(Error::new(ErrorCode::Io, "The operation was interrupted.")))?
        .map_err(ApiError)
}

#[derive(Deserialize)]
struct PathQuery {
    path: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct WriteBody {
    path: String,
    text: String,
    base_revision: Option<String>,
}

#[derive(Serialize)]
struct Revision {
    revision: String,
}

#[derive(Deserialize)]
struct CreateBody {
    path: String,
    text: String,
}

#[derive(Deserialize)]
struct RenameBody {
    from: String,
    to: String,
}

#[derive(Deserialize)]
struct SaveImageQuery {
    doc: String,
    name: String,
}

#[derive(Serialize)]
struct Src {
    src: String,
}

#[derive(Deserialize)]
struct ImageQuery {
    doc: String,
    src: String,
}

async fn list(State(workspace): Shared) -> Result<Json<Vec<String>>, ApiError> {
    blocking(move || Ok(workspace.list())).await.map(Json)
}

async fn read(
    State(workspace): Shared,
    Query(query): Query<PathQuery>,
) -> Result<Json<Doc>, ApiError> {
    blocking(move || workspace.read(&query.path))
        .await
        .map(Json)
}

async fn write(
    State(workspace): Shared,
    JsonBody(body): JsonBody<WriteBody>,
) -> Result<Json<Revision>, ApiError> {
    blocking(move || workspace.write(&body.path, &body.text, body.base_revision.as_deref()))
        .await
        .map(|revision| Json(Revision { revision }))
}

async fn create(
    State(workspace): Shared,
    JsonBody(body): JsonBody<CreateBody>,
) -> Result<Json<Doc>, ApiError> {
    blocking(move || workspace.create(&body.path, &body.text))
        .await
        .map(Json)
}

async fn rename(
    State(workspace): Shared,
    JsonBody(body): JsonBody<RenameBody>,
) -> Result<StatusCode, ApiError> {
    blocking(move || workspace.rename(&body.from, &body.to))
        .await
        .map(|()| StatusCode::NO_CONTENT)
}

async fn delete(
    State(workspace): Shared,
    Query(query): Query<PathQuery>,
) -> Result<StatusCode, ApiError> {
    blocking(move || workspace.delete(&query.path))
        .await
        .map(|()| StatusCode::NO_CONTENT)
}

async fn save_image(
    State(workspace): Shared,
    Query(query): Query<SaveImageQuery>,
    body: Bytes,
) -> Result<Json<Src>, ApiError> {
    blocking(move || workspace.save_image(&query.doc, &query.name, &body))
        .await
        .map(|src| Json(Src { src }))
}

async fn image(
    State(workspace): Shared,
    Query(query): Query<ImageQuery>,
) -> Result<Response, ApiError> {
    let (kind, bytes) = blocking(move || {
        let image = workspace.resolve_image(&query.doc, &query.src)?;
        let bytes = std::fs::read(&image.path).map_err(|e| Error::io(&query.src, &e))?;
        Ok((image.kind, bytes))
    })
    .await?;
    let mut response = bytes.into_response();
    let headers = response.headers_mut();
    headers.insert(header::CONTENT_TYPE, HeaderValue::from_static(kind.mime()));
    headers.insert(header::CACHE_CONTROL, HeaderValue::from_static("no-cache"));
    if kind == ImageType::Svg {
        // An SVG opened on its own must not run scripts with access to the API.
        headers.insert(
            header::CONTENT_SECURITY_POLICY,
            HeaderValue::from_static("default-src 'none'; style-src 'unsafe-inline'; sandbox"),
        );
    }
    Ok(response)
}

async fn reveal(State(workspace): Shared) -> Result<StatusCode, ApiError> {
    blocking(move || {
        let info = workspace.info();
        let location = info.location.unwrap_or_default();
        launch::reveal(std::path::Path::new(&location), info.file.is_some())
            .map_err(|e| Error::io(&location, &e))
    })
    .await
    .map(|()| StatusCode::NO_CONTENT)
}
