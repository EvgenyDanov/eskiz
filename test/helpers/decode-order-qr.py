"""Optional independent browser-evidence decoder: PIL + system libzbar, no network."""
import ctypes as C, sys, json, io
from PIL import Image, ImageDraw
z=C.CDLL('libzbar.so.0')
z.zbar_image_scanner_create.restype=C.c_void_p
z.zbar_image_create.restype=C.c_void_p
z.zbar_image_set_format.argtypes=[C.c_void_p,C.c_ulong]
z.zbar_image_set_size.argtypes=[C.c_void_p,C.c_uint,C.c_uint]
z.zbar_image_set_data.argtypes=[C.c_void_p,C.c_void_p,C.c_ulong,C.c_void_p]
z.zbar_scan_image.argtypes=[C.c_void_p,C.c_void_p]
z.zbar_scan_image.restype=C.c_int
z.zbar_image_first_symbol.argtypes=[C.c_void_p]; z.zbar_image_first_symbol.restype=C.c_void_p
z.zbar_symbol_get_data.argtypes=[C.c_void_p]; z.zbar_symbol_get_data.restype=C.c_void_p
z.zbar_symbol_get_data_length.argtypes=[C.c_void_p];z.zbar_symbol_get_data_length.restype=C.c_uint
z.zbar_symbol_get_type.argtypes=[C.c_void_p];z.zbar_symbol_get_type.restype=C.c_int
z.zbar_image_destroy.argtypes=[C.c_void_p];z.zbar_image_scanner_destroy.argtypes=[C.c_void_p]
p=Image.open(sys.argv[1]).convert('L')
if len(sys.argv)>2:
    width=int(sys.argv[2]);height=round(p.height*width/p.width);p=p.resize((width,height),Image.Resampling.LANCZOS)
    if len(sys.argv)>3 and sys.argv[3]=='occlude':
        # A small central scratch (~1–2 data cells), away from the three corner finders.
        # This is deliberately a test-only image alteration, never a production overlay.
        x=round(width*.54);y=round(height*.43);side=max(3,round(width*.03))
        ImageDraw.Draw(p).rectangle((x,y,x+side-1,y+side-1),fill=255)
    buf=io.BytesIO();p.save(buf,format='JPEG',quality=55);buf.seek(0);p=Image.open(buf).convert('L')
data=C.create_string_buffer(p.tobytes());sc=z.zbar_image_scanner_create();im=z.zbar_image_create()
try:
    z.zbar_image_set_format(im,int.from_bytes(b'Y800','little'));z.zbar_image_set_size(im,*p.size);z.zbar_image_set_data(im,C.cast(data,C.c_void_p),len(p.tobytes()),None)
    if z.zbar_scan_image(sc,im)<=0:raise ValueError('QR not decoded')
    sym=z.zbar_image_first_symbol(im)
    if z.zbar_symbol_get_type(sym)!=64:raise ValueError('Not a QR symbol')
    result=C.string_at(z.zbar_symbol_get_data(sym),z.zbar_symbol_get_data_length(sym)).decode('utf-8')
    print(json.dumps(result,ensure_ascii=False))
finally:z.zbar_image_destroy(im);z.zbar_image_scanner_destroy(sc)
